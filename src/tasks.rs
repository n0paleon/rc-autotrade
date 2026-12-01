//! Detached tasks that must finish before the process exits.
//!
//! A purchase is spawned from the synchronous frame path (the engine returns an
//! [`crate::engine::EngineEvent::Submit`] and the wiring starts the HTTP call),
//! so it is owned by nothing in [`crate::runtime::Worker`]'s join-handle set. On
//! SIGTERM that used to mean a request could be accepted upstream but never
//! recorded in the loot log: the process exited while the task was in flight.
//!
//! The tracker gives shutdown one place to wait for those tasks. It is a plain
//! list behind a mutex (purchases are rare), and it prunes finished handles on
//! every registration so a long-running worker does not accumulate them.

use std::future::Future;
use std::sync::Mutex;
use std::time::Duration;

use tokio::task::JoinHandle;

use crate::lock::lock;

/// Tracks fire-and-forget tasks whose completion matters at shutdown.
#[derive(Default)]
pub struct TaskTracker {
    handles: Mutex<Vec<JoinHandle<()>>>,
}

impl TaskTracker {
    pub fn new() -> Self {
        Self::default()
    }

    /// Spawns `future` and tracks it until it finishes.
    pub fn spawn<F>(&self, future: F)
    where
        F: Future<Output = ()> + Send + 'static,
    {
        self.track(tokio::spawn(future));
    }

    /// Tracks an already-spawned handle.
    pub fn track(&self, handle: JoinHandle<()>) {
        let mut handles = lock(&self.handles);
        handles.retain(|handle| !handle.is_finished());
        handles.push(handle);
    }

    /// Number of tasks still running.
    pub fn len(&self) -> usize {
        lock(&self.handles)
            .iter()
            .filter(|handle| !handle.is_finished())
            .count()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    /// Waits for every tracked task, giving up after `timeout`.
    ///
    /// Returns how many tasks were still running when the deadline passed; the
    /// caller logs that so an abandoned purchase is visible instead of silent.
    pub async fn drain(&self, timeout: Duration) -> usize {
        let handles: Vec<JoinHandle<()>> = lock(&self.handles).drain(..).collect();
        if handles.is_empty() {
            return 0;
        }
        let deadline = tokio::time::Instant::now() + timeout;
        let mut remaining = 0;
        for handle in handles {
            if handle.is_finished() {
                continue;
            }
            if tokio::time::timeout_at(deadline, handle).await.is_err() {
                remaining += 1;
            }
        }
        remaining
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn drain_waits_for_a_tracked_task_to_finish() {
        let tracker = Arc::new(TaskTracker::new());
        let finished = Arc::new(AtomicUsize::new(0));

        let flag = finished.clone();
        tracker.spawn(async move {
            tokio::time::sleep(Duration::from_millis(30)).await;
            flag.fetch_add(1, Ordering::SeqCst);
        });
        assert_eq!(tracker.len(), 1);
        let remaining = tracker.drain(Duration::from_secs(5)).await;
        assert_eq!(
            remaining, 0,
            "a task that finishes inside the budget is awaited"
        );
        assert_eq!(finished.load(Ordering::SeqCst), 1);
        assert!(tracker.is_empty());
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn drain_reports_the_tasks_that_outlive_the_deadline() {
        let tracker = TaskTracker::new();
        tracker.spawn(async {
            tokio::time::sleep(Duration::from_secs(30)).await;
        });
        let remaining = tracker.drain(Duration::from_millis(20)).await;
        assert_eq!(
            remaining, 1,
            "an abandoned task must be counted, not hidden"
        );
        assert!(
            tracker.is_empty(),
            "the tracker drops the handles it drained"
        );
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn finished_handles_are_pruned_on_track() {
        let tracker = TaskTracker::new();
        tracker.spawn(async {});
        // Give the task a chance to complete before the next registration.
        tokio::time::sleep(Duration::from_millis(20)).await;
        tracker.spawn(async {});
        assert!(
            tracker.len() <= 1,
            "a finished handle must not accumulate in the tracker"
        );
    }
}
