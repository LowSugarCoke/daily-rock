use axum::{
    http::{HeaderName, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    Json,
};

/// The header that carries a machine-readable code next to an error's message, for the
/// few errors a client reacts to (the body stays a plain JSON string).
pub const ERROR_CODE_HEADER: &str = "x-error-code";
/// `ERROR_CODE_HEADER` value of a new rating refused because one was already made today.
pub const ALREADY_RATED_TODAY_CODE: &str = "already-rated-today";

/// Errors shared by the Daily Rock handlers.
#[derive(Debug)]
pub enum AppError {
    BadRequest(String),
    /// A new song was rated while today's Daily Selection is already rated: 400 with the
    /// "come back tomorrow" message and the `already-rated-today` error code.
    AlreadyRatedToday,
    NotFound(String),
    /// The request has no valid Cloudflare Access token. Carries no details.
    Unauthorized,
    /// A service the request depends on is down (for example Cloudflare's public keys).
    /// The cause is logged, never returned.
    Unavailable(String),
    /// The Worker's variables are missing or wrong (for example the Access settings).
    /// The reason is logged, never returned.
    Misconfigured(String),
    Internal(worker::Error),
}

/// Preserves a store failure as an internal application error.
impl From<worker::Error> for AppError {
    fn from(error: worker::Error) -> Self {
        Self::Internal(error)
    }
}

/// Converts application errors into JSON string responses.
/// Bad requests and missing resources retain their messages with status 400 or 404.
/// Unauthorized answers 401 "Unauthorized" and never says why the token was refused.
/// Internal and misconfiguration errors return status 500 and unavailable services status 503,
/// all with a fixed message without exposing details; the underlying cause is logged on the
/// server instead.
impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let mut code = None;
        let (status, message) = match self {
            Self::BadRequest(message) => (StatusCode::BAD_REQUEST, message),
            Self::AlreadyRatedToday => {
                code = Some(ALREADY_RATED_TODAY_CODE);
                (
                    StatusCode::BAD_REQUEST,
                    crate::handlers::ALREADY_RATED_TODAY.to_string(),
                )
            }
            Self::NotFound(message) => (StatusCode::NOT_FOUND, message),
            Self::Unauthorized => (StatusCode::UNAUTHORIZED, "Unauthorized".to_string()),
            Self::Unavailable(cause) => {
                log_error("Service unavailable", &cause);
                (
                    StatusCode::SERVICE_UNAVAILABLE,
                    "Service temporarily unavailable. Please try again.".to_string(),
                )
            }
            Self::Misconfigured(reason) => {
                log_error("Access misconfigured", &reason);
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Something went wrong. Please try again.".to_string(),
                )
            }
            Self::Internal(error) => {
                log_error("Internal error", &error);
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Something went wrong. Please try again.".to_string(),
                )
            }
        };

        let mut response = (status, Json(message)).into_response();
        if let Some(code) = code {
            response.headers_mut().insert(
                HeaderName::from_static(ERROR_CODE_HEADER),
                HeaderValue::from_static(code),
            );
        }
        response
    }
}

/// Records the real cause of an error in the Worker log (or stderr outside the Worker).
pub fn log_error(label: &str, cause: &dyn std::fmt::Display) {
    #[cfg(target_arch = "wasm32")]
    worker::console_error!("{label}: {cause}");
    #[cfg(not(target_arch = "wasm32"))]
    eprintln!("{label}: {cause}");
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::to_bytes;

    async fn assert_response(error: AppError, status: StatusCode, message: &str) {
        let response = error.into_response();
        assert_eq!(response.status(), status);
        assert_eq!(response.headers()["content-type"], "application/json");
        let bytes = to_bytes(response.into_body(), 4096).await.unwrap();
        let body: String = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(body, message);
    }

    #[tokio::test]
    async fn app_error_bad_request_keeps_unicode_and_quotes() {
        assert_response(
            AppError::BadRequest("評分 \"6\" 不在 1-5 範圍\n請重試".to_string()),
            StatusCode::BAD_REQUEST,
            "評分 \"6\" 不在 1-5 範圍\n請重試",
        )
        .await;
    }

    #[tokio::test]
    async fn app_error_already_rated_today_is_a_400_with_a_code_header() {
        let response = AppError::AlreadyRatedToday.into_response();
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        assert_eq!(
            response.headers()[ERROR_CODE_HEADER],
            ALREADY_RATED_TODAY_CODE
        );
        let bytes = to_bytes(response.into_body(), 4096).await.unwrap();
        let body: String = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(body, crate::handlers::ALREADY_RATED_TODAY);
    }

    #[tokio::test]
    async fn app_error_other_errors_carry_no_code_header() {
        let response = AppError::BadRequest("nope".to_string()).into_response();
        assert!(response.headers().get(ERROR_CODE_HEADER).is_none());
    }

    #[tokio::test]
    async fn app_error_not_found_keeps_message() {
        assert_response(
            AppError::NotFound("Rating not found".to_string()),
            StatusCode::NOT_FOUND,
            "Rating not found",
        )
        .await;
    }

    #[tokio::test]
    async fn app_error_unauthorized_is_a_plain_401() {
        assert_response(
            AppError::Unauthorized,
            StatusCode::UNAUTHORIZED,
            "Unauthorized",
        )
        .await;
    }

    #[tokio::test]
    async fn app_error_unavailable_hides_the_cause() {
        assert_response(
            AppError::Unavailable("certs request answered status 502".to_string()),
            StatusCode::SERVICE_UNAVAILABLE,
            "Service temporarily unavailable. Please try again.",
        )
        .await;
    }

    #[tokio::test]
    async fn app_error_misconfigured_is_a_500_that_hides_the_reason() {
        assert_response(
            AppError::Misconfigured("ACCESS_AUD is missing (private detail)".to_string()),
            StatusCode::INTERNAL_SERVER_ERROR,
            "Something went wrong. Please try again.",
        )
        .await;
    }

    #[tokio::test]
    async fn app_error_internal_hides_store_details() {
        assert_response(
            AppError::Internal(worker::Error::RustError(
                "D1 query failed: private-db".to_string(),
            )),
            StatusCode::INTERNAL_SERVER_ERROR,
            "Something went wrong. Please try again.",
        )
        .await;
    }

    #[test]
    fn app_error_from_preserves_original_error() {
        let converted = AppError::from(worker::Error::RustError("catalog unavailable".to_string()));
        match converted {
            AppError::Internal(error) => assert_eq!(error.to_string(), "catalog unavailable"),
            other => panic!("Expected Internal, got {other:?}"),
        }
    }

    fn propagate(result: worker::Result<u8>) -> Result<u8, AppError> {
        let rating = result?;
        Ok(rating)
    }

    #[test]
    fn app_error_question_mark_converts_store_failure() {
        let result = propagate(Err(worker::Error::RustError(
            "ratings unavailable".to_string(),
        )));
        match result {
            Err(AppError::Internal(error)) => assert_eq!(error.to_string(), "ratings unavailable"),
            other => panic!("Expected Internal, got {other:?}"),
        }
    }

    #[test]
    fn app_error_question_mark_keeps_success() {
        assert_eq!(propagate(Ok(5)).unwrap(), 5);
    }
}
