use axum_test::TestServer;
use backend::access::mode::AccessMode;
use backend::{
    app, app_with_store,
    store::{FailingStore, StoreOp},
};
use http::StatusCode;
use std::sync::Arc;

/// Every store operation fails, as a database outage would.
fn unavailable_store() -> Arc<FailingStore> {
    Arc::new(FailingStore::failing_all("D1 query failed: private-db"))
}

fn assert_store_error(response: axum_test::TestResponse) {
    response.assert_status(StatusCode::INTERNAL_SERVER_ERROR);
    assert_eq!(response.header("content-type"), "application/json");
    let message: String = response.json();
    assert_eq!(message, "Something went wrong. Please try again.");
}

#[tokio::test]
async fn app_error_progress_store_failure() {
    let server = TestServer::new(app_with_store(unavailable_store(), AccessMode::Disabled));
    assert_store_error(server.get("/api/progress").await);
}

#[tokio::test]
async fn app_error_daily_selection_store_failure() {
    let server = TestServer::new(app_with_store(unavailable_store(), AccessMode::Disabled));
    assert_store_error(server.get("/api/daily_selection").await);
}

#[tokio::test]
async fn app_error_history_store_failure() {
    let server = TestServer::new(app_with_store(unavailable_store(), AccessMode::Disabled));
    assert_store_error(server.get("/api/history").await);
}

#[tokio::test]
async fn app_error_submit_store_failure() {
    let server = TestServer::new(app_with_store(unavailable_store(), AccessMode::Disabled));
    assert_store_error(
        server
            .post("/api/ratings")
            .json(&serde_json::json!({
                "daily_selection_id": "1", "rating": 5
            }))
            .await,
    );
}

#[tokio::test]
async fn app_error_submit_save_failure() {
    // Today's song passes the rating checks, then the write itself fails.
    let store = FailingStore::new().failing(StoreOp::SaveRating, "D1 query failed: private-db");
    let server = TestServer::new(app_with_store(Arc::new(store), AccessMode::Disabled));
    assert_store_error(
        server
            .post("/api/ratings")
            .json(&serde_json::json!({
                "daily_selection_id": "1", "rating": 5
            }))
            .await,
    );
}

#[tokio::test]
async fn app_error_submit_rating_lookup_failure() {
    // Song 2 isn't today's song, so the handler has to ask whether it was rated before.
    let store = FailingStore::new().failing(StoreOp::HasRating, "D1 query failed: private-db");
    let server = TestServer::new(app_with_store(Arc::new(store), AccessMode::Disabled));
    assert_store_error(
        server
            .post("/api/ratings")
            .json(&serde_json::json!({
                "daily_selection_id": "2", "rating": 5
            }))
            .await,
    );
}

#[tokio::test]
async fn app_error_update_store_failure() {
    let server = TestServer::new(app_with_store(unavailable_store(), AccessMode::Disabled));
    assert_store_error(
        server
            .put("/api/ratings/r1")
            .json(&serde_json::json!({"rating": 3}))
            .await,
    );
}

#[tokio::test]
async fn app_error_validation_keeps_public_message() {
    let server = TestServer::new(app());
    let response = server
        .post("/api/ratings")
        .json(&serde_json::json!({
            "daily_selection_id": "1", "rating": 6
        }))
        .await;
    response.assert_status(StatusCode::BAD_REQUEST);
    assert_eq!(response.json::<String>(), "Rating must be between 1 and 5");
}

#[tokio::test]
async fn app_error_missing_rating_keeps_public_message() {
    let server = TestServer::new(app());
    let response = server
        .put("/api/ratings/missing")
        .json(&serde_json::json!({"rating": 3}))
        .await;
    response.assert_status(StatusCode::NOT_FOUND);
    assert_eq!(response.json::<String>(), "Rating not found");
}

#[tokio::test]
async fn app_error_daily_selection_day_lookup_failure() {
    // Today's song is found by asking what was rated today; when that fails, so does the page.
    let store = FailingStore::new().failing(
        StoreOp::GetLatestRatingBetween,
        "D1 query failed: private-db",
    );
    let server = TestServer::new(app_with_store(Arc::new(store), AccessMode::Disabled));
    assert_store_error(server.get("/api/daily_selection").await);
}

#[tokio::test]
async fn app_error_submit_day_lookup_failure() {
    let store = FailingStore::new().failing(
        StoreOp::GetLatestRatingBetween,
        "D1 query failed: private-db",
    );
    let server = TestServer::new(app_with_store(Arc::new(store), AccessMode::Disabled));
    assert_store_error(
        server
            .post("/api/ratings")
            .json(&serde_json::json!({
                "daily_selection_id": "1", "rating": 5
            }))
            .await,
    );
}
