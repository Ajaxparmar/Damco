from pathlib import Path
from typing import Literal

from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_name: str = "Morning Brief"
    app_env: str = "dev"
    database_url: SecretStr | None = None

    model_provider: Literal["openai", "anthropic"] = "openai"
    model_name: str = "gpt-4o-mini"
    anthropic_api_key: str = ""
    openai_api_key: str = ""

    model_config = SettingsConfigDict(
        env_file=Path(__file__).resolve().parents[2] / ".env", extra="ignore"
    )


settings = Settings()
