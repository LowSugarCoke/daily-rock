use crate::errors::AppError;
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::IntoResponse,
    Json,
};
use serde::{Deserialize, Serialize};

#[derive(Serialize)]
pub struct HealthResponse {
    pub status: &'static str,
}

pub async fn health_check() -> impl IntoResponse {
    Json(HealthResponse { status: "ok" })
}

#[derive(Deserialize)]
pub struct GreetQuery {
    pub name: Option<String>,
}

#[derive(Serialize, Deserialize)]
pub struct GreetResponse {
    pub message: String,
}

#[allow(unused_variables)]
pub async fn greet(Query(query): Query<GreetQuery>) -> impl IntoResponse {
    let name = query.name.unwrap_or_else(|| "Guest".to_string());
    Json(GreetResponse {
        message: format!("Hello, {}!", name),
    })
}

pub async fn get_current_daily_selection(
    State(state): State<crate::AppState>,
) -> Result<Json<crate::store::Song>, AppError> {
    let song = state
        .song_store
        .get_daily_selection()
        .await?
        .ok_or_else(|| AppError::NotFound("No song found".to_string()))?;
    Ok(Json(song))
}

/// Longest accepted song or rating id, in bytes.
const MAX_ID_LEN: usize = 64;
/// Longest accepted note, in characters.
const MAX_NOTE_CHARS: usize = 1024;
/// Lowest and highest star rating.
const MIN_RATING: u8 = 1;
const MAX_RATING: u8 = 5;

/// Rejects an id longer than `MAX_ID_LEN` with `message`.
fn validate_id(id: &str, message: &str) -> Result<(), AppError> {
    if id.len() > MAX_ID_LEN {
        return Err(AppError::BadRequest(message.to_string()));
    }
    Ok(())
}

/// Rejects a star rating outside `MIN_RATING..=MAX_RATING`.
fn validate_rating(rating: u8) -> Result<(), AppError> {
    if !(MIN_RATING..=MAX_RATING).contains(&rating) {
        return Err(AppError::BadRequest(format!(
            "Rating must be between {MIN_RATING} and {MAX_RATING}"
        )));
    }
    Ok(())
}

/// Rejects a note longer than `MAX_NOTE_CHARS` characters.
fn validate_note(note: &str) -> Result<(), AppError> {
    if note.chars().count() > MAX_NOTE_CHARS {
        return Err(AppError::BadRequest(format!(
            "Note must be {MAX_NOTE_CHARS} characters or less"
        )));
    }
    Ok(())
}

#[derive(Deserialize, Serialize)]
pub struct CreateRatingRequest {
    pub daily_selection_id: String,
    pub rating: u8,
    pub note: Option<String>,
}

/// Only the current daily selection can get a new rating. A song that already has a
/// rating stays open for re-rating, which updates the existing rating. Any other song,
/// such as a future one or an unknown id, is rejected.
async fn ensure_rateable(
    store: &(dyn crate::store::SongStore + Send + Sync),
    song_id: &str,
) -> Result<(), AppError> {
    let is_current = store
        .get_daily_selection()
        .await?
        .is_some_and(|song| song.id == song_id);
    if is_current || store.has_rating(song_id.to_string()).await? {
        return Ok(());
    }
    Err(AppError::BadRequest(
        "Only today's song can be rated".to_string(),
    ))
}

pub async fn submit_rating(
    State(state): State<crate::AppState>,
    Json(payload): Json<CreateRatingRequest>,
) -> Result<impl IntoResponse, AppError> {
    validate_id(
        &payload.daily_selection_id,
        "Daily selection ID is too long",
    )?;
    validate_rating(payload.rating)?;
    if let Some(ref note) = payload.note {
        validate_note(note)?;
    }
    ensure_rateable(state.song_store.as_ref(), &payload.daily_selection_id).await?;

    // Generate a simple in-memory rating id
    let rating_id = {
        #[cfg(target_arch = "wasm32")]
        {
            format!("r_{}", worker::js_sys::Date::now() as u64)
        }
        #[cfg(not(target_arch = "wasm32"))]
        {
            format!(
                "r_{}",
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_nanos()
            )
        }
    };

    let rating = crate::store::Rating {
        id: rating_id,
        daily_selection_id: payload.daily_selection_id,
        rating: payload.rating,
        note: payload.note,
        timestamp: None,
    };

    state.song_store.save_rating(rating).await?;
    Ok((StatusCode::CREATED, Json("Rating saved")))
}

pub async fn get_listening_history(
    State(state): State<crate::AppState>,
    Query(query): Query<crate::store::HistoryQuery>,
) -> Result<Json<Vec<crate::store::HistoryItem>>, AppError> {
    Ok(Json(state.song_store.get_history(query).await?))
}

pub async fn get_progress(
    State(state): State<crate::AppState>,
) -> Result<Json<Vec<crate::progress::EraProgress>>, AppError> {
    Ok(Json(
        crate::progress::load_progress(state.song_store.as_ref()).await?,
    ))
}

/// Body of `PUT /api/ratings/{id}`. A field left out keeps its current value.
#[derive(Deserialize, Serialize, Default)]
pub struct UpdateRatingRequest {
    pub rating: Option<u8>,
    pub note: Option<String>,
}

/// `PUT /api/ratings/{id}`: edits the rating and/or note of a past rating.
///
/// An empty note removes the note. Responds 400 for invalid input (nothing is saved),
/// 404 when no rating has this id, and 200 with the updated rating otherwise.
pub async fn update_rating(
    State(state): State<crate::AppState>,
    Path(id): Path<String>,
    Json(payload): Json<UpdateRatingRequest>,
) -> Result<Json<crate::store::Rating>, AppError> {
    validate_id(&id, "Rating ID is too long")?;

    if payload.rating.is_none() && payload.note.is_none() {
        return Err(AppError::BadRequest("Nothing to update".to_string()));
    }

    if let Some(rating) = payload.rating {
        validate_rating(rating)?;
    }
    if let Some(ref note) = payload.note {
        validate_note(note)?;
    }

    let rating = state
        .song_store
        .update_rating(id, payload.rating, payload.note)
        .await?
        .ok_or_else(|| AppError::NotFound("Rating not found".to_string()))?;
    Ok(Json(rating))
}
