# CivicPulse API — local development image.
# Production hardening (multi-stage build, non-root runtime user tuning,
# gunicorn workers) is deliberately deferred to a later phase.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app

# Install dependencies first so that editing application code does not
# invalidate the dependency layer. The placeholder package satisfies the
# editable install; the real sources arrive with the COPY below.
COPY pyproject.toml ./
RUN mkdir -p app \
    && touch app/__init__.py \
    && pip install --upgrade pip \
    # torch from the CPU index FIRST, so the resolver already has a satisfying
    # build when the editable install below asks for it. The default PyPI wheel
    # pulls the entire CUDA stack — roughly 3.5 GB of nvidia-*/triton packages
    # that cannot run on a CPU-only container and quadruple the image.
    && pip install --index-url https://download.pytorch.org/whl/cpu "torch>=2.9,<3.0" \
    && pip install -e ".[dev,local-analyzer]"

COPY . .
RUN chmod +x entrypoint.sh

EXPOSE 8000

# Uses the stdlib so the image needs no extra packages. Non-zero exit on any
# failure marks the container unhealthy.
HEALTHCHECK --interval=10s --timeout=5s --start-period=15s --retries=5 \
    CMD python -c "import urllib.request as u; u.urlopen('http://127.0.0.1:8000/health', timeout=4)" || exit 1

# entrypoint.sh runs `alembic upgrade head` — failing fast on a migration
# error — before exec'ing whatever CMD (or a Compose `command:` override) is
# supplied. There is no `Base.metadata.create_all` anywhere in the app;
# schema changes only ever happen through this migration step.
ENTRYPOINT ["./entrypoint.sh"]
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
