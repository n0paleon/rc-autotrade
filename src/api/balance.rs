use std::time::Duration;

use serde_json::Value;

use super::BALANCE_TIMEOUT_MS;
use super::client::ApiClient;
use super::parse::{message_from, read_json};
use super::types::{BalanceResult, Credentials};

/// `data.balances.rlt` as an integer micro-RLT amount.
///
/// Rollercoin reports it as a number; string values are accepted too because
/// proxies occasionally re-encode large integers. A missing, non-numeric or
/// negative value is a malformed payload, not a zero balance.
pub(super) fn parse_rlt_raw(body: &Value) -> Option<i64> {
    let value = body.pointer("/data/balances/rlt")?;
    let number = match value {
        Value::Number(number) => number.as_f64(),
        Value::String(text) => text.trim().parse::<f64>().ok(),
        _ => None,
    }?;
    if !number.is_finite() || number < 0.0 || number > i64::MAX as f64 {
        return None;
    }
    Some(number.round() as i64)
}

impl ApiClient {
    /// Reads the linked account's RLT balance from the static profile endpoint.
    ///
    /// Only the bearer token is required; the endpoint has no CSRF challenge and
    /// no request body. The Cloudflare cookie is sent when one is stored, exactly
    /// like every other upstream call.
    pub async fn fetch_balance(&self, credentials: &Credentials) -> BalanceResult {
        self.touch();
        let started = std::time::Instant::now();
        let mut headers = self.headers(credentials, false);
        // The profile page is the natural referer for this endpoint; the
        // marketplace referer the shared helper adds describes another page.
        if let Ok(value) = reqwest::header::HeaderValue::from_str(&format!("{}/", self.base_url)) {
            headers.insert("referer", value);
        }
        let result = self
            .http
            .get(format!(
                "{}/api/profile/static-user-profile-data",
                self.base_url
            ))
            .headers(headers)
            .timeout(Duration::from_millis(BALANCE_TIMEOUT_MS))
            .send()
            .await;

        match result {
            Ok(response) => {
                let status = response.status().as_u16();
                let (body, text) = read_json(response).await;
                self.record_http(started, true, None);
                self.log_debug_balance(status, started, text.len());
                if !matches!(status, 200..=299) {
                    return BalanceResult {
                        ok: false,
                        status,
                        error: Some(message_from(
                            body.as_ref(),
                            &text,
                            "Balance request was rejected.",
                        )),
                        unauthorized: status == 401,
                        ..Default::default()
                    };
                }
                let Some(body) = body else {
                    return BalanceResult {
                        ok: false,
                        status,
                        error: Some(
                            "Upstream returned a non-JSON response (Cloudflare challenge or maintenance?)."
                                .to_string(),
                        ),
                        unauthorized: false,
                        ..Default::default()
                    };
                };
                if body.get("success").and_then(Value::as_bool) != Some(true) {
                    let error = body
                        .get("error")
                        .and_then(Value::as_str)
                        .filter(|value| !value.trim().is_empty())
                        .or_else(|| {
                            body.get("message")
                                .and_then(Value::as_str)
                                .filter(|value| !value.trim().is_empty())
                        })
                        .unwrap_or("Balance response was not successful.")
                        .to_string();
                    return BalanceResult {
                        ok: false,
                        status,
                        error: Some(error),
                        unauthorized: false,
                        ..Default::default()
                    };
                }
                match parse_rlt_raw(&body) {
                    Some(rlt_raw) => BalanceResult {
                        ok: true,
                        status,
                        rlt_raw: Some(rlt_raw),
                        error: None,
                        unauthorized: false,
                    },
                    None => BalanceResult {
                        ok: false,
                        status,
                        error: Some("Profile response did not include an RLT balance.".into()),
                        unauthorized: false,
                        ..Default::default()
                    },
                }
            }
            Err(error) => {
                let message = if error.is_timeout() {
                    crate::net_error::describe_with_timeout(
                        &error,
                        Duration::from_millis(BALANCE_TIMEOUT_MS),
                    )
                } else {
                    crate::net_error::describe(&error)
                };
                self.record_http(started, false, Some(&message));
                if let Some(logger) = &self.logger {
                    logger.debug_lazy("http", || {
                        format!(
                            "GET /api/profile/static-user-profile-data failed after {:.1}ms: {message}",
                            started.elapsed().as_secs_f64() * 1000.0
                        )
                    });
                }
                BalanceResult {
                    ok: false,
                    status: 0,
                    error: Some(message),
                    unauthorized: false,
                    ..Default::default()
                }
            }
        }
    }

    fn log_debug_balance(&self, status: u16, started: std::time::Instant, bytes: usize) {
        if let Some(logger) = &self.logger {
            logger.debug_lazy("http", || {
                format!(
                    "GET /api/profile/static-user-profile-data -> {status} in {:.1}ms ({bytes} body bytes)",
                    started.elapsed().as_secs_f64() * 1000.0
                )
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_the_rlt_balance_from_the_documented_shape() {
        let body = json!({
            "success": true,
            "data": {
                "user": { "id": "u1" },
                "balances": { "rlt": 1035346630_i64, "btc": 4176 },
                "currencies_config": []
            },
            "error": ""
        });
        assert_eq!(parse_rlt_raw(&body), Some(1_035_346_630));
    }

    #[test]
    fn accepts_a_string_encoded_balance() {
        let body = json!({ "data": { "balances": { "rlt": "2500000" } } });
        assert_eq!(parse_rlt_raw(&body), Some(2_500_000));
    }

    #[test]
    fn a_missing_or_negative_balance_is_not_zero() {
        assert_eq!(
            parse_rlt_raw(&json!({ "data": { "balances": { "btc": 1 } } })),
            None
        );
        assert_eq!(
            parse_rlt_raw(&json!({ "data": { "balances": { "rlt": -1 } } })),
            None
        );
        assert_eq!(
            parse_rlt_raw(&json!({ "data": { "balances": { "rlt": "nope" } } })),
            None
        );
    }
}
