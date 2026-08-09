"""Domain services: queries, mutations, and their transaction boundaries.

Routes stay thin by delegating here. There is no repository/use-case layer
underneath this — these functions talk to SQLAlchemy directly, because that
indirection wouldn't clarify anything a FastAPI interviewer would ask about.
"""
