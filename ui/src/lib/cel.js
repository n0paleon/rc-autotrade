/**
 * A dependency-free CEL-style rule engine for deck table filters.
 *
 * The Rust worker evaluates the same language for the order-log table, so the
 * two implementations are pinned to one shared fixture (`tests/fixtures/cel-cases.json`):
 * values must agree and errors must agree on `kind` and character `position`.
 * This module therefore keeps the language deliberately small:
 *
 * * tokenizer → recursive-descent parser → static type checker → evaluator;
 * * positions are zero-based indexes into the source and always point at the
 *   start of the offending token (see the comments on each error site);
 * * the evaluator is total on plain JSON rows: missing paths, null values and
 *   type surprises degrade to `null`/`false` rather than throwing.
 *
 * Qualified field paths such as `runtime.lastPrice` are catalog entries, not
 * dynamic object walks. They are resolved greedily while parsing and checked
 * against the catalog, because the Rust side has no notion of a nested object.
 */

const MAX_RULE_LENGTH = 2000;

const NUMBER = "number";
const TEXT = "text";
const BOOLEAN = "boolean";
const LIST = "list";
const NULL = "null";
const UNKNOWN = "unknown";

const FIELD_CATEGORIES = Object.freeze({
  number: NUMBER,
  text: TEXT,
  boolean: BOOLEAN
});

const TYPE_BY_CATEGORY = Object.freeze({
  [NUMBER]: Object.freeze({ category: NUMBER }),
  [TEXT]: Object.freeze({ category: TEXT }),
  [BOOLEAN]: Object.freeze({ category: BOOLEAN }),
  [NULL]: Object.freeze({ category: NULL }),
  [UNKNOWN]: Object.freeze({ category: UNKNOWN })
});

/**
 * Method catalogue. Arity is checked after the receiver, so a missing argument
 * points at the `)` of an empty call and an extra one at its own start.
 */
const METHODS = Object.freeze({
  contains: { arity: 1, result: BOOLEAN },
  startsWith: { arity: 1, result: BOOLEAN },
  endsWith: { arity: 1, result: BOOLEAN },
  lowerAscii: { arity: 0, result: TEXT },
  upperAscii: { arity: 0, result: TEXT },
  trim: { arity: 0, result: TEXT },
  size: { arity: 0, result: NUMBER }
});

/** Function catalogue, arity-checked by the type checker (not the parser). */
const FUNCTIONS = Object.freeze({
  now: { arity: 0, result: NUMBER },
  seconds: { arity: 1, result: NUMBER },
  minutes: { arity: 1, result: NUMBER },
  hours: { arity: 1, result: NUMBER },
  days: { arity: 1, result: NUMBER },
  abs: { arity: 1, result: NUMBER }
});

const COMPARISON_OPERATORS = new Set(["==", "!=", "<", "<=", ">", ">=", "in"]);
const TWO_CHAR_OPERATORS = new Set(["==", "!=", "<=", ">=", "&&", "||"]);
const SINGLE_CHAR_OPERATORS = new Set([
  "?", ":", ".", ",", "(", ")", "[", "]",
  "<", ">", "+", "-", "*", "/", "%", "!"
]);

const STRING_ESCAPES = Object.freeze({
  "\\": "\\",
  '"': '"',
  "'": "'",
  n: "\n",
  t: "\t",
  r: "\r"
});

/**
 * Compiles one rule against the field catalog.
 *
 * Returns `{ ok: true, program }` or `{ ok: false, error }`. Parsing always
 * runs to completion before type checking so a syntax error anywhere wins over
 * a type error earlier in the tree, matching the shared fixture's precedence.
 */
export function compileCel(source, fields) {
  const text = typeof source === "string" ? source : source == null ? "" : String(source);

  // The length limit is decided before anything is tokenized, so even an
  // unparseable 2001-character rule reports `too-long` at the cut-off.
  if (text.length > MAX_RULE_LENGTH) {
    return failure("too-long", `The rule is longer than ${MAX_RULE_LENGTH} characters.`, MAX_RULE_LENGTH);
  }
  if (text.trim() === "") {
    return failure("syntax", "The rule is empty.", 0);
  }

  const catalog = buildCatalog(fields);

  let ast;
  try {
    ast = parseRule(text);
  } catch (error) {
    return failureFrom(error);
  }

  let type;
  try {
    type = checkType(ast, catalog);
  } catch (error) {
    return failureFrom(error);
  }
  if (type.category !== BOOLEAN) {
    return failure("type", "The rule must evaluate to true or false.", 0);
  }

  return {
    ok: true,
    program: {
      source: text,
      fields: collectFields(ast),
      // `now` is injectable for tests and for replaying historical rows. Every
      // reachable operation is guarded, and the catch is a last line of defence
      // for arbitrary JSON values reaching typed node kinds.
      matches(row, now = Date.now()) {
        try {
          return truthy(evaluate(ast, row, now));
        } catch {
          return false;
        }
      }
    }
  };
}

function failure(kind, message, position) {
  return { ok: false, error: { kind, message, position } };
}

function failureFrom(error) {
  if (error && error.cel === true) {
    return failure(error.kind, error.message, error.position);
  }
  // Only reachable if the engine itself has a bug; still keep the contract of
  // returning a structured result instead of throwing at the call site.
  return failure("syntax", "The rule could not be compiled.", 0);
}

function raise(kind, message, position) {
  throw { cel: true, kind, message, position };
}

function buildCatalog(fields) {
  const catalog = new Map();
  for (const field of Array.isArray(fields) ? fields : []) {
    if (!field || typeof field.name !== "string") continue;
    const category = FIELD_CATEGORIES[field.type];
    if (!category) continue;
    // `nullable` only describes possible runtime values; the static language
    // treats a nullable number/text/boolean exactly like its non-nullable form.
    catalog.set(field.name, category);
  }
  return catalog;
}

/* ------------------------------------------------------------------------- *
 * Tokenizer
 * ------------------------------------------------------------------------- */

function tokenize(source) {
  const tokens = [];
  let index = 0;

  while (index < source.length) {
    const char = source[index];
    if (isWhitespace(char)) {
      index += 1;
      continue;
    }

    const start = index;

    if (char === '"' || char === "'") {
      const { token, nextIndex } = readStringToken(source, start);
      tokens.push(token);
      index = nextIndex;
      continue;
    }

    if (isDigit(char) || (char === "." && isDigit(source[index + 1]))) {
      const { token, nextIndex } = readNumberToken(source, start);
      tokens.push(token);
      index = nextIndex;
      continue;
    }

    if (isIdentifierStart(char)) {
      let end = index + 1;
      while (isIdentifierPart(source[end])) end += 1;
      const word = source.slice(index, end);
      if (word === "true" || word === "false" || word === "null") {
        tokens.push({ type: "keyword", value: word, pos: start });
      } else if (word === "in") {
        // `in` is an operator, never a field name, so it must not fall into the
        // identifier branch even though its spelling is identifier-shaped.
        tokens.push({ type: "operator", value: word, pos: start });
      } else {
        tokens.push({ type: "ident", value: word, pos: start });
      }
      index = end;
      continue;
    }

    const pair = source.slice(index, index + 2);
    if (TWO_CHAR_OPERATORS.has(pair)) {
      tokens.push({ type: "operator", value: pair, pos: start });
      index += 2;
      continue;
    }
    if (SINGLE_CHAR_OPERATORS.has(char)) {
      tokens.push({ type: "operator", value: char, pos: start });
      index += 1;
      continue;
    }

    raise("syntax", `Unexpected character ${JSON.stringify(char)}.`, start);
  }

  tokens.push({ type: "eof", value: "", pos: source.length });
  return tokens;
}

function readStringToken(source, start) {
  const quote = source[start];
  let index = start + 1;
  let value = "";

  while (index < source.length) {
    const char = source[index];

    if (char === quote) {
      return {
        token: { type: "string", value, pos: start },
        nextIndex: index + 1
      };
    }

    // The contract pins raw line breaks and unterminated strings to the end of
    // the rule, not to the offending character.
    if (char === "\n" || char === "\r") {
      raise("syntax", "A string cannot contain a line break.", source.length);
    }

    if (char === "\\") {
      const escape = source[index + 1];
      if (escape === undefined) {
        raise("syntax", "Unterminated string.", source.length);
      }
      if (!Object.hasOwn(STRING_ESCAPES, escape)) {
        raise("syntax", `Unknown escape sequence "\\${escape}".`, index);
      }
      value += STRING_ESCAPES[escape];
      index += 2;
      continue;
    }

    value += char;
    index += 1;
  }

  raise("syntax", "Unterminated string.", source.length);
}

function readNumberToken(source, start) {
  let index = start;

  if (source[index] === ".") {
    index += 1;
    while (isDigit(source[index])) index += 1;
  } else {
    while (isDigit(source[index])) index += 1;
    if (source[index] === ".") {
      index += 1;
      while (isDigit(source[index])) index += 1;
    }
  }

  if (source[index] === "e" || source[index] === "E") {
    const exponentStart = index;
    index += 1;
    if (source[index] === "+" || source[index] === "-") index += 1;
    if (!isDigit(source[index])) {
      raise("syntax", "Malformed number literal.", exponentStart);
    }
    while (isDigit(source[index])) index += 1;
  }

  const value = Number(source.slice(start, index));
  if (Number.isNaN(value)) {
    raise("syntax", "Malformed number literal.", start);
  }
  return {
    token: { type: "number", value, pos: start },
    nextIndex: index
  };
}

function isWhitespace(char) {
  return /\s/.test(char);
}

function isDigit(char) {
  return char >= "0" && char <= "9";
}

function isIdentifierStart(char) {
  return (char >= "A" && char <= "Z") || (char >= "a" && char <= "z") || char === "_";
}

function isIdentifierPart(char) {
  return isIdentifierStart(char) || isDigit(char);
}

/* ------------------------------------------------------------------------- *
 * Parser
 * ------------------------------------------------------------------------- */

/**
 * Precedence ladder, lowest first. Each function parses the level above it and
 * loops, so everything is left-associative except unary, ternary branches and
 * postfix chains, which recurse.
 *
 *   ternary ?:  →  ||  →  &&  →  comparisons / in  →  + -  →  * / %  →  unary
 *   →  postfix (field/method)  →  primary
 */
function parseRule(source) {
  const parser = { tokens: tokenize(source), index: 0 };
  const ast = parseTernary(parser);
  const extra = peek(parser);
  if (extra.type !== "eof") {
    raise("syntax", `Unexpected token ${describeToken(extra)}.`, extra.pos);
  }
  return ast;
}

function parseTernary(parser) {
  const condition = parseOr(parser);
  if (!isOperator(parser, "?")) return condition;

  const question = advance(parser);
  const consequent = parseTernary(parser);
  if (!isOperator(parser, ":")) {
    raise("syntax", "Expected ':' to complete the conditional.", peek(parser).pos);
  }
  advance(parser);
  const alternate = parseTernary(parser);
  // The type checker reports branch mismatches at the `?`, so keep its position.
  return { kind: "ternary", condition, consequent, alternate, pos: question.pos };
}

function parseOr(parser) {
  let left = parseAnd(parser);
  while (isOperator(parser, "||")) {
    const operator = advance(parser);
    const right = parseAnd(parser);
    left = { kind: "binary", operator: operator.value, left, right, pos: operator.pos };
  }
  return left;
}

function parseAnd(parser) {
  let left = parseComparison(parser);
  while (isOperator(parser, "&&")) {
    const operator = advance(parser);
    const right = parseComparison(parser);
    left = { kind: "binary", operator: operator.value, left, right, pos: operator.pos };
  }
  return left;
}

function parseComparison(parser) {
  let left = parseAdditive(parser);
  while (
    peek(parser).type === "operator" &&
    COMPARISON_OPERATORS.has(peek(parser).value)
  ) {
    const operator = advance(parser);
    const right = parseAdditive(parser);
    left = { kind: "binary", operator: operator.value, left, right, pos: operator.pos };
  }
  return left;
}

function parseAdditive(parser) {
  let left = parseMultiplicative(parser);
  while (isOperator(parser, "+") || isOperator(parser, "-")) {
    const operator = advance(parser);
    const right = parseMultiplicative(parser);
    left = { kind: "binary", operator: operator.value, left, right, pos: operator.pos };
  }
  return left;
}

function parseMultiplicative(parser) {
  let left = parseUnary(parser);
  while (
    isOperator(parser, "*") || isOperator(parser, "/") || isOperator(parser, "%")
  ) {
    const operator = advance(parser);
    const right = parseUnary(parser);
    left = { kind: "binary", operator: operator.value, left, right, pos: operator.pos };
  }
  return left;
}

function parseUnary(parser) {
  const token = peek(parser);
  if (token.type === "operator" && (token.value === "!" || token.value === "-")) {
    advance(parser);
    return {
      kind: "unary",
      operator: token.value,
      operand: parseUnary(parser),
      pos: token.pos
    };
  }
  return parsePostfix(parser);
}

function parsePostfix(parser) {
  let node = parsePrimary(parser);

  while (isOperator(parser, ".")) {
    advance(parser);
    const name = peek(parser);
    if (name.type !== "ident") {
      raise("syntax", "Expected a field or method name after '.'.", name.pos);
    }
    advance(parser);

    if (isOperator(parser, "(")) {
      advance(parser);
      const { args, argsAt } = parseArguments(parser);
      node = { kind: "method", receiver: node, name: name.value, args, argsAt, pos: name.pos };
      continue;
    }

    if (node.kind === "path") {
      // A bare dotted chain stays one unresolved path until the checker looks
      // up the longest catalog name, which keeps unknown-field positions at
      // the first identifier of the path.
      node = { kind: "path", segments: [...node.segments, name.value], pos: node.pos };
    } else {
      node = { kind: "select", receiver: node, name: name.value, pos: name.pos };
    }
  }

  return node;
}

function parsePrimary(parser) {
  const token = peek(parser);

  if (token.type === "number") {
    advance(parser);
    return { kind: "number", value: token.value, pos: token.pos };
  }
  if (token.type === "string") {
    advance(parser);
    return { kind: "string", value: token.value, pos: token.pos };
  }
  if (token.type === "keyword") {
    advance(parser);
    if (token.value === "null") return { kind: "null", pos: token.pos };
    return { kind: "boolean", value: token.value === "true", pos: token.pos };
  }
  if (token.type === "ident") {
    advance(parser);
    if (isOperator(parser, "(")) {
      advance(parser);
      const { args, argsAt } = parseArguments(parser);
      return { kind: "call", name: token.value, args, argsAt, pos: token.pos };
    }
    return { kind: "path", segments: [token.value], pos: token.pos };
  }
  if (isOperator(parser, "(")) {
    advance(parser);
    const value = parseTernary(parser);
    if (!isOperator(parser, ")")) {
      raise("syntax", "Expected ')' to close the group.", peek(parser).pos);
    }
    advance(parser);
    // Keep the parenthesis position for errors that name an expression's start.
    return { kind: "group", value, pos: token.pos };
  }
  if (isOperator(parser, "[")) {
    advance(parser);
    const items = [];
    if (isOperator(parser, "]")) {
      advance(parser);
      return { kind: "list", items, pos: token.pos };
    }
    items.push(parseTernary(parser));
    while (isOperator(parser, ",")) {
      advance(parser);
      const next = peek(parser);
      if (next.type === "eof" || isOperator(parser, "]")) {
        raise("syntax", "Expected a list element.", next.pos);
      }
      items.push(parseTernary(parser));
    }
    if (!isOperator(parser, "]")) {
      raise("syntax", "Expected ']' to close the list.", peek(parser).pos);
    }
    advance(parser);
    return { kind: "list", items, pos: token.pos };
  }

  raise("syntax", `Unexpected token ${describeToken(token)}.`, token.pos);
}

/**
 * Parses `( rule ("," rule)* )?`. `argsAt` is the position where an argument
 * would have started, so an arity error can point at the gap rather than at
 * the call name (for an empty call that is the `)`). Empty calls are legal at
 * parse time: the checker owns arity, which is what makes `now()` work.
 */
function parseArguments(parser) {
  const argsAt = peek(parser).pos;
  const closing = peek(parser);
  if (closing.type === "operator" && closing.value === ")") {
    advance(parser);
    return { args: [], argsAt };
  }

  const args = [parseTernary(parser)];
  while (isOperator(parser, ",")) {
    advance(parser);
    const next = peek(parser);
    if (next.type === "eof" || (next.type === "operator" && next.value === ")")) {
      raise("syntax", "Expected an argument.", next.pos);
    }
    args.push(parseTernary(parser));
  }

  if (!isOperator(parser, ")")) {
    raise("syntax", "Expected ')' to close the call.", peek(parser).pos);
  }
  advance(parser);
  return { args, argsAt };
}

function peek(parser, offset = 0) {
  const index = Math.min(parser.index + offset, parser.tokens.length - 1);
  return parser.tokens[index];
}

function advance(parser) {
  const token = parser.tokens[parser.index];
  parser.index = Math.min(parser.index + 1, parser.tokens.length - 1);
  return token;
}

function isOperator(parser, value) {
  const token = peek(parser);
  return token.type === "operator" && token.value === value;
}

function describeToken(token) {
  if (token.type === "eof") return "the end of the rule";
  return JSON.stringify(token.value);
}

/* ------------------------------------------------------------------------- *
 * Static type checker
 * ------------------------------------------------------------------------- */

/**
 * Determines the type of the whole tree, throwing the first error in
 * depth-first left-to-right order. Every node kind carries a `pos` so the
 * checker can point at the token the contract names for its error site.
 */
function checkType(node, catalog) {
  switch (node.kind) {
    case "number":
      return TYPE_BY_CATEGORY[NUMBER];
    case "string":
      return TYPE_BY_CATEGORY[TEXT];
    case "boolean":
      return TYPE_BY_CATEGORY[BOOLEAN];
    case "null":
      return TYPE_BY_CATEGORY[NULL];
    case "path": {
      const name = node.segments.join(".");
      const category = catalog.get(name);
      if (!category) {
        raise("unknown-field", `Unknown field "${name}".`, node.pos);
      }
      return TYPE_BY_CATEGORY[category];
    }
    case "group":
      return checkType(node.value, catalog);
    case "list": {
      const elements = [];
      for (const item of node.items) {
        const type = checkType(item, catalog);
        elements.push({ category: type.category, pos: item.pos });
      }
      return { category: LIST, elements };
    }
    case "unary":
      return checkUnary(node, catalog);
    case "binary":
      return checkBinary(node, catalog);
    case "ternary":
      return checkTernary(node, catalog);
    case "call":
      return checkCall(node, catalog);
    case "method":
      return checkMethod(node, catalog);
    case "select":
      // Field selection only makes sense on catalog paths; other receivers
      // have no catalog entries to resolve against.
      raise("unknown-field", `Unknown field "${node.name}".`, node.pos);
    default:
      return TYPE_BY_CATEGORY[UNKNOWN];
  }
}

function checkUnary(node, catalog) {
  const operand = checkType(node.operand, catalog);
  if (node.operator === "!") {
    if (operand.category !== BOOLEAN) {
      raise("type", "Operator \"!\" needs a true/false operand.", node.pos);
    }
    return TYPE_BY_CATEGORY[BOOLEAN];
  }
  if (operand.category !== NUMBER) {
    raise("type", "Operator \"-\" needs a numeric operand.", node.pos);
  }
  return TYPE_BY_CATEGORY[NUMBER];
}

/**
 * Both operand subtrees are checked before the operator is validated, so an
 * inner error (unknown field, nested type error) is reported before the outer
 * one, matching the depth-first left-to-right rule.
 */
function checkBinary(node, catalog) {
  const left = checkType(node.left, catalog);
  const right = checkType(node.right, catalog);

  switch (node.operator) {
    case "&&":
    case "||":
      if (left.category !== BOOLEAN || right.category !== BOOLEAN) {
        raise("type", `Operator "${node.operator}" needs true/false operands.`, node.pos);
      }
      return TYPE_BY_CATEGORY[BOOLEAN];

    case "==":
    case "!=":
      if (!categoriesComparable(left.category, right.category)) {
        raise(
          "type",
          `Cannot compare ${left.category} with ${right.category}.`,
          node.pos
        );
      }
      return TYPE_BY_CATEGORY[BOOLEAN];

    case "<":
    case "<=":
    case ">":
    case ">=": {
      const bothNumbers = left.category === NUMBER && right.category === NUMBER;
      const bothText = left.category === TEXT && right.category === TEXT;
      if (!bothNumbers && !bothText) {
        raise(
          "type",
          `Operator "${node.operator}" needs two numbers or two strings.`,
          node.pos
        );
      }
      return TYPE_BY_CATEGORY[BOOLEAN];
    }

    case "+":
    case "-":
    case "*":
    case "/":
    case "%":
      if (left.category !== NUMBER || right.category !== NUMBER) {
        raise("type", `Operator "${node.operator}" needs numeric operands.`, node.pos);
      }
      return TYPE_BY_CATEGORY[NUMBER];

    case "in": {
      if (right.category !== LIST) {
        raise("type", `The right side of "in" must be a list.`, node.pos);
      }
      for (const element of right.elements) {
        if (!categoriesComparable(left.category, element.category)) {
          // The contract points at the offending element, not at `in`.
          raise(
            "type",
            `List element of type ${element.category} cannot be tested with "in".`,
            element.pos
          );
        }
      }
      return TYPE_BY_CATEGORY[BOOLEAN];
    }

    default:
      return TYPE_BY_CATEGORY[UNKNOWN];
  }
}

function checkTernary(node, catalog) {
  const condition = checkType(node.condition, catalog);
  if (condition.category !== BOOLEAN) {
    raise("type", "The condition of \"?\" must be true or false.", node.pos);
  }

  const consequent = checkType(node.consequent, catalog);
  const alternate = checkType(node.alternate, catalog);
  const category = mergeBranchCategories(consequent.category, alternate.category);
  if (category === null) {
    raise("type", "The branches of \"?\" must have compatible types.", node.pos);
  }
  return category === LIST ? { category: LIST, elements: [] } : TYPE_BY_CATEGORY[category];
}

function checkCall(node, catalog) {
  const spec = FUNCTIONS[node.name];
  if (!spec) {
    raise("unknown-function", `Unknown function "${node.name}".`, node.pos);
  }

  // Arity is a syntax error where the argument should have been: the gap after
  // `(` when one is missing, or the first surplus argument's start.
  if (node.args.length < spec.arity) {
    raise("syntax", `Function "${node.name}" needs ${spec.arity} argument(s).`, node.argsAt);
  }
  if (node.args.length > spec.arity) {
    raise(
      "syntax",
      `Function "${node.name}" accepts ${spec.arity} argument(s).`,
      node.args[spec.arity].pos
    );
  }

  // Arguments are then checked in source order; a bad type keeps the
  // function-call kind and points at the argument expression.
  const args = node.args.map((arg) => checkType(arg, catalog));
  for (let index = 0; index < args.length; index += 1) {
    if (args[index].category !== NUMBER) {
      raise(
        "type",
        `Function "${node.name}" needs numeric arguments.`,
        node.args[index].pos
      );
    }
  }
  return TYPE_BY_CATEGORY[spec.result];
}

function checkMethod(node, catalog) {
  const receiver = checkType(node.receiver, catalog);
  const spec = METHODS[node.name];

  // A bad receiver and an unknown method both point at the method name.
  if (!spec || receiver.category !== TEXT) {
    raise("method", `Method "${node.name}" is not available on ${receiver.category}.`, node.pos);
  }

  // As with functions, wrong arity is a syntax error at the gap or at the
  // first extra argument; only a wrong argument *type* is a method error.
  if (node.args.length < spec.arity) {
    raise("syntax", `Method "${node.name}" needs ${spec.arity} argument(s).`, node.argsAt);
  }
  if (node.args.length > spec.arity) {
    raise(
      "syntax",
      `Method "${node.name}" accepts ${spec.arity} argument(s).`,
      node.args[spec.arity].pos
    );
  }

  const args = node.args.map((arg) => checkType(arg, catalog));
  for (let index = 0; index < args.length; index += 1) {
    if (args[index].category !== TEXT) {
      raise(
        "method",
        `Method "${node.name}" needs text arguments.`,
        node.args[index].pos
      );
    }
  }
  return TYPE_BY_CATEGORY[spec.result];
}

/** Equality and `in` allow a null/unknown side; otherwise categories must match. */
function categoriesComparable(left, right) {
  if (left === NULL || right === NULL || left === UNKNOWN || right === UNKNOWN) {
    return true;
  }
  return left === right;
}

/** Branch compatibility for the ternary. `null`/`unknown` merge with anything. */
function mergeBranchCategories(left, right) {
  if (left === NULL && right === NULL) return NULL;
  if (left === NULL) return right;
  if (right === NULL) return left;
  if (left === UNKNOWN || right === UNKNOWN) return UNKNOWN;
  if (left !== right) return null;
  // The contract lists scalar categories; list/list is also structurally sound.
  if (left === NUMBER || left === TEXT || left === BOOLEAN || left === LIST) return left;
  return null;
}

/* ------------------------------------------------------------------------- *
 * Field references
 * ------------------------------------------------------------------------- */

function collectFields(root) {
  const fields = [];
  const seen = new Set();

  const walk = (node) => {
    switch (node.kind) {
      case "path": {
        const name = node.segments.join(".");
        if (!seen.has(name)) {
          seen.add(name);
          fields.push(name);
        }
        return;
      }
      case "group":
        walk(node.value);
        return;
      case "unary":
        walk(node.operand);
        return;
      case "binary":
        walk(node.left);
        walk(node.right);
        return;
      case "ternary":
        walk(node.condition);
        walk(node.consequent);
        walk(node.alternate);
        return;
      case "call":
        for (const arg of node.args) walk(arg);
        return;
      case "method":
        walk(node.receiver);
        for (const arg of node.args) walk(arg);
        return;
      case "list":
        for (const item of node.items) walk(item);
        return;
      case "select":
        walk(node.receiver);
        return;
      default:
        return;
    }
  };

  walk(root);
  return fields;
}

/* ------------------------------------------------------------------------- *
 * Evaluator
 * ------------------------------------------------------------------------- */

function evaluate(node, row, now) {
  switch (node.kind) {
    case "number":
      return node.value;
    case "string":
      return node.value;
    case "boolean":
      return node.value;
    case "null":
      return null;
    case "group":
      return evaluate(node.value, row, now);
    case "path":
      return readPath(row, node.segments);
    case "list":
      return node.items.map((item) => evaluate(item, row, now));
    case "unary": {
      const value = evaluate(node.operand, row, now);
      if (node.operator === "!") return !truthy(value);
      return typeof value === "number" ? -value : null;
    }
    case "binary":
      return evaluateBinary(node, row, now);
    case "ternary":
      return truthy(evaluate(node.condition, row, now))
        ? evaluate(node.consequent, row, now)
        : evaluate(node.alternate, row, now);
    case "call":
      return evaluateCall(node, row, now);
    case "method":
      return evaluateMethod(node, row, now);
    default:
      return null;
  }
}

/**
 * Walks a dotted catalog path through the row. A missing parent or a parent
 * that is not an object yields null; this mirrors the Rust side, where an
 * absent column reads as null rather than as an error.
 */
function readPath(row, segments) {
  let current = row;
  for (const segment of segments) {
    if (current === null || typeof current !== "object") return null;
    current = current[segment];
    if (current === undefined) return null;
  }
  return current === undefined ? null : current;
}

function evaluateBinary(node, row, now) {
  const left = evaluate(node.left, row, now);

  if (node.operator === "&&") {
    // Both boolean operators short-circuit and return a boolean; truthiness is
    // defined below for the nullable runtime values the static checker allows.
    return truthy(left) ? truthy(evaluate(node.right, row, now)) : false;
  }
  if (node.operator === "||") {
    return truthy(left) ? true : truthy(evaluate(node.right, row, now));
  }

  const right = evaluate(node.right, row, now);

  switch (node.operator) {
    case "==":
      return valuesEqual(left, right);
    case "!=":
      return !valuesEqual(left, right);
    case "in":
      return containsValue(right, left);
    case "+":
      return arithmetic(left, right, (a, b) => a + b);
    case "-":
      return arithmetic(left, right, (a, b) => a - b);
    case "*":
      return arithmetic(left, right, (a, b) => a * b);
    case "/":
      return arithmetic(left, right, (a, b) => (b === 0 ? null : a / b));
    case "%":
      // JavaScript `%` keeps the dividend's sign, which is the contract.
      return arithmetic(left, right, (a, b) => (b === 0 ? null : a % b));
    case "<":
      return compareOrder(left, right, (comparison) => comparison < 0);
    case "<=":
      return compareOrder(left, right, (comparison) => comparison <= 0);
    case ">":
      return compareOrder(left, right, (comparison) => comparison > 0);
    case ">=":
      return compareOrder(left, right, (comparison) => comparison >= 0);
    default:
      return null;
  }
}

/** Arithmetic only accepts actual numbers; null or JSON surprises become null. */
function arithmetic(left, right, operation) {
  if (typeof left !== "number" || typeof right !== "number") return null;
  return operation(left, right);
}

/** Ordering with null on either side is false and never throws. */
function compareOrder(left, right, accept) {
  if (left === null || right === null) return false;
  if (typeof left === "number" && typeof right === "number") {
    return accept(compareNumbers(left, right));
  }
  if (typeof left === "string" && typeof right === "string") {
    return accept(compareText(left, right));
  }
  return false;
}

function compareNumbers(left, right) {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

/**
 * Rust compares strings by UTF-8 bytes, which orders by Unicode scalar value;
 * JavaScript's `<` orders by UTF-16 code units and disagrees for astral
 * characters, so compare code points explicitly to keep parity.
 */
function compareText(left, right) {
  const leftPoints = Array.from(left);
  const rightPoints = Array.from(right);
  const shared = Math.min(leftPoints.length, rightPoints.length);
  for (let index = 0; index < shared; index += 1) {
    const difference = leftPoints[index].codePointAt(0) - rightPoints[index].codePointAt(0);
    if (difference !== 0) return difference;
  }
  return leftPoints.length - rightPoints.length;
}

/**
 * Structural equality: exact for scalars, element-wise for lists. A null list
 * element equals only another null, and mismatched categories are unequal.
 */
function valuesEqual(left, right) {
  if (left === null || right === null) return left === right;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right)) return false;
    if (left.length !== right.length) return false;
    for (let index = 0; index < left.length; index += 1) {
      if (!valuesEqual(left[index], right[index])) return false;
    }
    return true;
  }
  if (typeof left !== typeof right) return false;
  return left === right;
}

/** `in` is false for a null needle or a non-list haystack. */
function containsValue(list, value) {
  if (value === null || !Array.isArray(list)) return false;
  return list.some((item) => valuesEqual(item, value));
}

function evaluateCall(node, row, now) {
  const spec = FUNCTIONS[node.name];
  if (!spec || node.args.length !== spec.arity) return null;

  switch (node.name) {
    case "now":
      return typeof now === "number" ? now : null;
    case "seconds":
      return scaledMilliseconds(node.args[0], 1000, row, now);
    case "minutes":
      return scaledMilliseconds(node.args[0], 60_000, row, now);
    case "hours":
      return scaledMilliseconds(node.args[0], 3_600_000, row, now);
    case "days":
      return scaledMilliseconds(node.args[0], 86_400_000, row, now);
    case "abs": {
      const value = evaluate(node.args[0], row, now);
      return typeof value === "number" ? Math.abs(value) : null;
    }
    default:
      return null;
  }
}

function scaledMilliseconds(node, factor, row, now) {
  const value = evaluate(node, row, now);
  // A null argument stays null instead of becoming zero, matching Rust.
  return typeof value === "number" ? value * factor : null;
}

function evaluateMethod(node, row, now) {
  const receiver = evaluate(node.receiver, row, now);
  const spec = METHODS[node.name];

  // A null (or non-text) receiver means the whole method chain is null.
  if (!spec || typeof receiver !== "string") return null;
  if (node.args.length !== spec.arity) return null;

  if (spec.arity === 1) {
    const argument = evaluate(node.args[0], row, now);
    if (typeof argument !== "string") return null;
    switch (node.name) {
      case "contains":
        return receiver.includes(argument);
      case "startsWith":
        return receiver.startsWith(argument);
      case "endsWith":
        return receiver.endsWith(argument);
      default:
        return null;
    }
  }

  switch (node.name) {
    case "lowerAscii":
      // ASCII-only on purpose: non-ASCII letters must survive unchanged.
      return receiver.replace(/[A-Z]/g, (char) => char.toLowerCase());
    case "upperAscii":
      return receiver.replace(/[a-z]/g, (char) => char.toUpperCase());
    case "trim":
      return receiver.trim();
    case "size":
      // Count Unicode code points, not UTF-16 code units.
      return [...receiver].length;
    default:
      return null;
  }
}

/**
 * Runtime truthiness, which intentionally differs from the static types: the
 * static checker rejects non-boolean operands, but a nullable field can still
 * arrive as null, and safety requires a defined answer for every value.
 */
function truthy(value) {
  if (value === null || value === undefined) return false;
  switch (typeof value) {
    case "number":
      return value !== 0;
    case "string":
      return value.length > 0;
    case "boolean":
      return value;
    case "object":
      return Array.isArray(value) ? value.length > 0 : true;
    default:
      return true;
  }
}
