"""Production entry point: `uvicorn api.server:app`. Tests use create_app directly."""

import os

from dotenv import load_dotenv

from api.gateway import StripeGateway
from api.main import create_app

load_dotenv()

app = create_app(
    stripe=StripeGateway(os.environ["STRIPE_API_KEY"]),
    db_path=os.environ.get("DB_PATH", "data/moneymap.duckdb"),
    webhook_secret=os.environ["STRIPE_WEBHOOK_SECRET"],
    web_url=os.environ.get("WEB_URL", "http://localhost:3000"),
    refresh_on_start=True,
    apps_per_day=int(os.environ.get("APPS_PER_DAY", "3")),
    max_live_apps=int(os.environ.get("MAX_LIVE_APPS", "25")),
    cleanup_token=os.environ.get("CLEANUP_TOKEN"),  # without it the nightly cleanup door stays closed
)
