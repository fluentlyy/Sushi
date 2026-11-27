"""Customer reviews API endpoints backed by SQLite."""

from __future__ import annotations

from datetime import datetime, timezone
from fastapi import APIRouter, Depends, Query, Request, status

from app.database import get_db
from app.middleware import review_rate_limiter
from app.schemas import ReviewCreateIn, ReviewOut, ReviewsListResponse

router = APIRouter(prefix="/api/reviews", tags=["reviews"])


def _check_review_rate_limit(request: Request) -> None:
    review_rate_limiter.check(request)


@router.get("", response_model=ReviewsListResponse)
def list_reviews(
    limit: int = Query(default=30, ge=1, le=100),
) -> ReviewsListResponse:
    with get_db() as conn:
        stats = conn.execute(
            "SELECT COUNT(*) AS cnt, COALESCE(AVG(rating), 0) AS avg_rating FROM reviews"
        ).fetchone()
        rows = conn.execute(
            """
            SELECT id, author_name, rating, comment, created_at
            FROM reviews
            ORDER BY id DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()

    return ReviewsListResponse(
        average_rating=round(float(stats["avg_rating"]), 1),
        total_count=int(stats["cnt"]),
        reviews=[
            ReviewOut(
                id=r["id"],
                author_name=r["author_name"],
                rating=r["rating"],
                comment=r["comment"],
                created_at=r["created_at"],
            )
            for r in rows
        ],
    )


@router.post(
    "",
    response_model=ReviewOut,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(_check_review_rate_limit)],
)
def create_review(payload: ReviewCreateIn) -> ReviewOut:
    created_at = datetime.now(timezone.utc).isoformat()
    with get_db() as conn:
        cursor = conn.execute(
            """
            INSERT INTO reviews (author_name, rating, comment, created_at)
            VALUES (?, ?, ?, ?)
            """,
            (payload.author_name, payload.rating, payload.comment, created_at),
        )
        review_id = int(cursor.lastrowid)

    return ReviewOut(
        id=review_id,
        author_name=payload.author_name,
        rating=payload.rating,
        comment=payload.comment,
        created_at=created_at,
    )
