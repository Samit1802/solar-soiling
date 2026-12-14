import json
import os
import secrets
import sqlite3
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Optional

from cryptography.fernet import Fernet
from dotenv import dotenv_values, load_dotenv
from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jose import JWTError, jwt
from passlib.context import CryptContext
from pydantic import BaseModel, Field

ROOT_DIR = Path(__file__).resolve().parent.parent
ENV_PATH = ROOT_DIR / ".env"
GITIGNORE_PATH = ROOT_DIR / ".gitignore"
DB_PATH = str(ROOT_DIR / "data" / "soiling_telemetry.db")

ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_HOURS = 24

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
bearer_scheme = HTTPBearer(auto_error=False)
router = APIRouter(prefix="/api/auth", tags=["auth"])


def _ensure_gitignore_has_env() -> None:
    if not GITIGNORE_PATH.exists():
        GITIGNORE_PATH.write_text(".env\n", encoding="utf-8")
        return
    lines = {line.strip() for line in GITIGNORE_PATH.read_text(encoding="utf-8").splitlines()}
    if ".env" not in lines:
        with GITIGNORE_PATH.open("a", encoding="utf-8") as fh:
            fh.write("\n.env\n")


def ensure_env_config() -> dict:
    """Loads .env and auto-generates JWT_SECRET_KEY / ENCRYPTION_KEY if absent."""
    _ensure_gitignore_has_env()
    existing = dict(dotenv_values(ENV_PATH)) if ENV_PATH.exists() else {}
    updated = False

    admin_email = (os.getenv("ADMIN_EMAIL") or existing.get("ADMIN_EMAIL") or "admin@solarclean.ai").strip()
    admin_password = os.getenv("ADMIN_PASSWORD") or existing.get("ADMIN_PASSWORD") or "SolarClean@2026"
    jwt_secret = (os.getenv("JWT_SECRET_KEY") or existing.get("JWT_SECRET_KEY") or "").strip()
    enc_key = (os.getenv("ENCRYPTION_KEY") or existing.get("ENCRYPTION_KEY") or "").strip()

    if not jwt_secret:
        jwt_secret = secrets.token_urlsafe(48)
        existing["JWT_SECRET_KEY"] = jwt_secret
        updated = True
    if not enc_key:
        enc_key = Fernet.generate_key().decode("utf-8")
        existing["ENCRYPTION_KEY"] = enc_key
        updated = True
    if "ADMIN_EMAIL" not in existing:
        existing["ADMIN_EMAIL"] = admin_email
        updated = True
    if "ADMIN_PASSWORD" not in existing:
        existing["ADMIN_PASSWORD"] = admin_password
        updated = True

    if updated or not ENV_PATH.exists():
        lines = [f"{k}={v}" for k, v in existing.items() if v is not None]
        ENV_PATH.write_text("\n".join(lines) + "\n", encoding="utf-8")

    load_dotenv(ENV_PATH, override=False)
    os.environ.setdefault("ADMIN_EMAIL", admin_email)
    os.environ.setdefault("ADMIN_PASSWORD", admin_password)
    os.environ.setdefault("JWT_SECRET_KEY", jwt_secret)
    os.environ.setdefault("ENCRYPTION_KEY", enc_key)
    return {
        "ADMIN_EMAIL": os.environ["ADMIN_EMAIL"],
        "ADMIN_PASSWORD": os.environ["ADMIN_PASSWORD"],
        "JWT_SECRET_KEY": os.environ["JWT_SECRET_KEY"],
        "ENCRYPTION_KEY": os.environ["ENCRYPTION_KEY"],
    }


def get_auth_conn() -> sqlite3.Connection:
    os.makedirs(ROOT_DIR / "data", exist_ok=True)
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


def hash_password(password: str) -> str:
    return pwd_context.hash(password)


def verify_password(plain_password: str, password_hash: str) -> bool:
    return pwd_context.verify(plain_password, password_hash)


def get_fernet() -> Fernet:
    cfg = ensure_env_config()
    return Fernet(cfg["ENCRYPTION_KEY"].encode("utf-8"))


def encrypt_credentials(payload: dict) -> str:
    raw = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    return get_fernet().encrypt(raw).decode("utf-8")


def decrypt_credentials(token: str) -> dict:
    raw = get_fernet().decrypt(token.encode("utf-8"))
    return json.loads(raw.decode("utf-8"))


def create_access_token(user_id: int, email: str, expires_delta: Optional[timedelta] = None) -> str:
    cfg = ensure_env_config()
    expire = datetime.now(timezone.utc) + (expires_delta or timedelta(hours=ACCESS_TOKEN_EXPIRE_HOURS))
    payload = {"sub": str(user_id), "email": email, "exp": expire}
    return jwt.encode(payload, cfg["JWT_SECRET_KEY"], algorithm=ALGORITHM)


def init_auth_db(conn: Optional[sqlite3.Connection] = None) -> int:
    """
    Creates users & inverter_connections tables, safely adds plants.user_id,
    seeds initial admin account if users is empty, and assigns utility_3mw_plant_01.
    Returns seeded/existing admin user id.
    """
    cfg = ensure_env_config()
    owns_conn = conn is None
    if conn is None:
        conn = get_auth_conn()

    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            email TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            full_name TEXT NOT NULL,
            created_at TEXT NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS inverter_connections (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            plant_id TEXT NOT NULL,
            provider TEXT NOT NULL,
            encrypted_credentials TEXT NOT NULL,
            inverter_plant_sn TEXT,
            last_synced_at TEXT,
            sync_status TEXT NOT NULL DEFAULT 'connected'
        )
        """
    )
    conn.execute("CREATE INDEX IF NOT EXISTS idx_conn_plant_id ON inverter_connections(plant_id)")

    try:
        conn.execute("ALTER TABLE plants ADD COLUMN user_id INTEGER")
    except sqlite3.OperationalError:
        pass  # Column already exists or plants created with user_id

    count_row = conn.execute("SELECT COUNT(*) AS cnt FROM users").fetchone()
    if int(count_row["cnt"]) == 0:
        now_iso = datetime.now(timezone.utc).isoformat(timespec="seconds")
        conn.execute(
            """
            INSERT INTO users (email, password_hash, full_name, created_at)
            VALUES (?, ?, ?, ?)
            """,
            (
                cfg["ADMIN_EMAIL"].lower(),
                hash_password(cfg["ADMIN_PASSWORD"]),
                "SolarClean Admin",
                now_iso,
            ),
        )
        conn.commit()

    admin_row = conn.execute(
        "SELECT id FROM users WHERE LOWER(email) = LOWER(?) LIMIT 1",
        (cfg["ADMIN_EMAIL"],),
    ).fetchone()
    if not admin_row:
        admin_row = conn.execute("SELECT id FROM users ORDER BY id ASC LIMIT 1").fetchone()

    admin_id = int(admin_row["id"])
    # Assign utility_3mw_plant_01 and any pre-existing unowned plants to admin
    conn.execute(
        "UPDATE plants SET user_id = ? WHERE plant_id = 'utility_3mw_plant_01' AND (user_id IS NULL OR user_id = 0)",
        (admin_id,),
    )
    conn.execute("UPDATE plants SET user_id = ? WHERE user_id IS NULL", (admin_id,))
    conn.commit()

    if owns_conn:
        conn.close()
    return admin_id


def _serialize_user(row: sqlite3.Row) -> dict:
    return {
        "id": int(row["id"]),
        "email": str(row["email"]),
        "full_name": str(row["full_name"]),
        "created_at": str(row["created_at"]),
    }


def get_current_user(credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme)) -> dict:
    if not credentials or credentials.scheme.lower() != "bearer" or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    cfg = ensure_env_config()
    try:
        payload = jwt.decode(credentials.credentials, cfg["JWT_SECRET_KEY"], algorithms=[ALGORITHM])
        user_id = int(payload.get("sub", ""))
    except (JWTError, ValueError, TypeError) as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired authentication token.",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc

    conn = get_auth_conn()
    user = conn.execute("SELECT id, email, full_name, created_at FROM users WHERE id = ?", (user_id,)).fetchone()
    conn.close()
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User account not found.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return _serialize_user(user)


def verify_plant_ownership(conn: sqlite3.Connection, plant_id: str, user_id: int) -> sqlite3.Row:
    plant = conn.execute("SELECT * FROM plants WHERE plant_id = ?", (plant_id,)).fetchone()
    if not plant:
        raise HTTPException(status_code=404, detail=f"Plant '{plant_id}' not found.")
    owner_id = plant["user_id"] if "user_id" in plant.keys() else None
    if owner_id is None or int(owner_id) != int(user_id):
        raise HTTPException(status_code=403, detail=f"You do not have access to plant '{plant_id}'.")
    return plant


class RegisterRequest(BaseModel):
    email: str = Field(..., min_length=5, max_length=120)
    password: str = Field(..., min_length=6, max_length=128)
    full_name: str = Field(..., min_length=2, max_length=100)


class LoginRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=120)
    password: str = Field(..., min_length=1, max_length=128)


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(..., min_length=1, max_length=128)
    new_password: str = Field(..., min_length=6, max_length=128)


@router.post("/register")
def register_user(req: RegisterRequest):
    email_norm = req.email.strip().lower()
    if "@" not in email_norm or "." not in email_norm.split("@")[-1]:
        raise HTTPException(status_code=422, detail="Enter a valid email address.")
    full_name = req.full_name.strip()
    now_iso = datetime.now(timezone.utc).isoformat(timespec="seconds")

    conn = get_auth_conn()
    existing = conn.execute("SELECT id FROM users WHERE LOWER(email) = ?", (email_norm,)).fetchone()
    if existing:
        conn.close()
        raise HTTPException(status_code=409, detail="An account with this email already exists.")

    cur = conn.execute(
        "INSERT INTO users (email, password_hash, full_name, created_at) VALUES (?, ?, ?, ?)",
        (email_norm, hash_password(req.password), full_name, now_iso),
    )
    user_id = int(cur.lastrowid)
    conn.commit()
    user_row = conn.execute(
        "SELECT id, email, full_name, created_at FROM users WHERE id = ?", (user_id,)
    ).fetchone()
    conn.close()

    token = create_access_token(user_id=user_id, email=email_norm)
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": _serialize_user(user_row),
    }


@router.post("/login")
def login_user(req: LoginRequest):
    email_norm = req.email.strip().lower()
    conn = get_auth_conn()
    user_row = conn.execute("SELECT * FROM users WHERE LOWER(email) = ?", (email_norm,)).fetchone()
    conn.close()

    if not user_row or not verify_password(req.password, user_row["password_hash"]):
        raise HTTPException(status_code=401, detail="Invalid email or password.")

    user = _serialize_user(user_row)
    token = create_access_token(user_id=user["id"], email=user["email"])
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": user,
    }


@router.get("/me")
def get_me(current_user: dict = Depends(get_current_user)):
    return current_user


@router.post("/change-password")
def change_password(req: ChangePasswordRequest, current_user: dict = Depends(get_current_user)):
    conn = get_auth_conn()
    user_row = conn.execute("SELECT * FROM users WHERE id = ?", (current_user["id"],)).fetchone()
    if not user_row or not verify_password(req.current_password, user_row["password_hash"]):
        conn.close()
        raise HTTPException(status_code=400, detail="Current password is incorrect.")

    conn.execute(
        "UPDATE users SET password_hash = ? WHERE id = ?",
        (hash_password(req.new_password), current_user["id"]),
    )
    conn.commit()
    conn.close()
    return {"status": "password_updated", "email": current_user["email"]}
