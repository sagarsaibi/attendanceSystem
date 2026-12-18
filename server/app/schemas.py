from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class LoginRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    username: str = Field(min_length=1, max_length=60)
    password: str = Field(min_length=1, max_length=120)


class ChangePasswordRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    current_password: str = Field(min_length=1, max_length=120)
    new_password: str = Field(min_length=8, max_length=72)

    @field_validator("new_password")
    @classmethod
    def password_not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("New password cannot be only spaces")
        return value


class StudentUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    full_name: str | None = Field(default=None, max_length=80)
    email: str | None = Field(default=None, max_length=120)
    department: str | None = Field(default=None, max_length=80)
    year: str | None = Field(default=None, max_length=40)
    status: Literal["active", "inactive"] | None = None


class AdminOut(BaseModel):
    id: int
    username: str
    display_name: str


class LoginResponse(BaseModel):
    token: str
    token_type: str = "bearer"
    expires_in: int
    admin: AdminOut


class MessageResponse(BaseModel):
    message: str
