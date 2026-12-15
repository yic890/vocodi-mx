"""Configuración de entorno para VozCoDi MX.

Lee credenciales exclusivamente desde variables de entorno / archivo .env.
"""

from dataclasses import dataclass
import os
from pathlib import Path
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")


def _clean_supabase_url(raw: str) -> str:
    """Acepta tanto https://xxx.supabase.co como https://xxx.supabase.co/rest/v1/."""
    cleaned = raw.strip().rstrip("/")
    if cleaned.endswith("/rest/v1"):
        cleaned = cleaned[: -len("/rest/v1")].rstrip("/")
    return cleaned


@dataclass(frozen=True)
class Settings:
    """Parámetros de configuración de la aplicación."""

    pey_api_base: str = os.getenv("PEY_API_BASE", "https://api.pey.mx").rstrip("/")
    pey_api_key: str = os.getenv("PEY_API_KEY", "").strip()
    pey_webhook_secret: str = os.getenv("PEY_WEBHOOK_SECRET", "").strip()
    pey_bank_account_id: str = os.getenv("PEY_BANK_ACCOUNT_ID", "").strip()

    # Cascada de modelos de Visión IA
    gemini_api_key: str = os.getenv("GEMINI_API_KEY", "").strip()
    gemini_model: str = os.getenv("GEMINI_MODEL", "gemini-3.8-flash").strip()
    cerebras_api_key: str = os.getenv("CEREBRAS_API_KEY", "").strip()
    cerebras_model: str = os.getenv("CEREBRAS_MODEL", "qwen-3.8-27b").strip()
    nvidia_api_key: str = os.getenv("NVIDIA_API_KEY", "").strip()
    nvidia_model: str = os.getenv("NVIDIA_MODEL", "nvidia/nemotron-3.5-super-vl-120b-a12b").strip()

    # Base de datos (Supabase HTTPS REST si está configurado; si no, SQLite local)
    supabase_url: str = _clean_supabase_url(os.getenv("SUPABASE_URL", ""))
    supabase_key: str = os.getenv("SUPABASE_SERVICE_ROLE_KEY", os.getenv("SUPABASE_KEY", "")).strip()
    db_path: Path = Path(os.getenv("DB_PATH", str(BASE_DIR / "vocodi.db")))
    port: int = int(os.getenv("PORT", "8000"))

    @property
    def use_supabase(self) -> bool:
        return bool(self.supabase_url and self.supabase_key)


def get_settings() -> Settings:
    """Devuelve la configuración actual recargada desde entorno."""
    load_dotenv(BASE_DIR / ".env", override=True)
    return Settings(
        pey_api_base=os.getenv("PEY_API_BASE", "https://api.pey.mx").rstrip("/"),
        pey_api_key=os.getenv("PEY_API_KEY", "").strip(),
        pey_webhook_secret=os.getenv("PEY_WEBHOOK_SECRET", "").strip(),
        pey_bank_account_id=os.getenv("PEY_BANK_ACCOUNT_ID", "").strip(),
        gemini_api_key=os.getenv("GEMINI_API_KEY", "").strip(),
        gemini_model=os.getenv("GEMINI_MODEL", "gemini-3.8-flash").strip(),
        cerebras_api_key=os.getenv("CEREBRAS_API_KEY", "").strip(),
        cerebras_model=os.getenv("CEREBRAS_MODEL", "qwen-3.8-27b").strip(),
        nvidia_api_key=os.getenv("NVIDIA_API_KEY", "").strip(),
        nvidia_model=os.getenv("NVIDIA_MODEL", "nvidia/nemotron-3.5-super-vl-120b-a12b").strip(),
        supabase_url=_clean_supabase_url(os.getenv("SUPABASE_URL", "")),
        supabase_key=os.getenv("SUPABASE_SERVICE_ROLE_KEY", os.getenv("SUPABASE_KEY", "")).strip(),
        db_path=Path(os.getenv("DB_PATH", str(BASE_DIR / "vocodi.db"))),
        port=int(os.getenv("PORT", "8000")),
    )
