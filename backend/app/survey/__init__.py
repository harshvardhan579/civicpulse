"""Survey Intelligence: CSV import, sentiment analysis, and human review.

Everything that classifies text lives here. No module in this package imports a
SQLAlchemy session, and none of them sends survey text to a hosted model — the
OpenAI provider belongs to the Message Studio and is never used for survey
analysis. See docs/SURVEY_INTELLIGENCE.md.
"""
