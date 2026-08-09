"""AI Message Studio: contracts, providers, and the bounded workflow.

This package holds everything that talks to (or stands in for) a language
model. Nothing here imports a SQLAlchemy session — the workflow is pure, and
the service layer owns every transaction boundary. See docs/AI_WORKFLOW.md.
"""
