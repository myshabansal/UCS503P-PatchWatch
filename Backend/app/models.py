from datetime import datetime, timezone

from sqlalchemy import Boolean, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


def _now():
    return datetime.now(timezone.utc)


class Scan(Base):
    __tablename__ = "scans"

    id: Mapped[int] = mapped_column(primary_key=True)
    filename: Mapped[str] = mapped_column(String(255))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=_now)
    total_deps: Mapped[int] = mapped_column(Integer, default=0)
    skipped_deps: Mapped[int] = mapped_column(Integer, default=0)
    vulnerable_deps: Mapped[int] = mapped_column(Integer, default=0)
    critical: Mapped[int] = mapped_column(Integer, default=0)
    high: Mapped[int] = mapped_column(Integer, default=0)
    medium: Mapped[int] = mapped_column(Integer, default=0)
    low: Mapped[int] = mapped_column(Integer, default=0)

    findings: Mapped[list["Finding"]] = relationship(
        back_populates="scan", cascade="all, delete-orphan"
    )
    # New tables (not new columns on `scans`), so databases created by an earlier
    # version keep working - create_all() simply adds the missing tables.
    dependencies: Mapped[list["ScanDependency"]] = relationship(
        back_populates="scan", cascade="all, delete-orphan"
    )
    graph: Mapped["ScanGraph | None"] = relationship(
        back_populates="scan", cascade="all, delete-orphan", uselist=False
    )


class Finding(Base):
    __tablename__ = "findings"

    id: Mapped[int] = mapped_column(primary_key=True)
    scan_id: Mapped[int] = mapped_column(ForeignKey("scans.id"))
    package: Mapped[str] = mapped_column(String(255))
    version: Mapped[str] = mapped_column(String(64))
    vuln_id: Mapped[str] = mapped_column(String(64))
    summary: Mapped[str] = mapped_column(Text, default="")
    severity: Mapped[str] = mapped_column(String(16), default="UNKNOWN")
    fixed_versions: Mapped[str] = mapped_column(String(255), default="")
    aliases: Mapped[str] = mapped_column(String(255), default="")
    # CVSS base score (0.0-10.0) and vector; None when the advisory has no CVSS vector.
    cvss_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    cvss_vector: Mapped[str | None] = mapped_column(String(255), nullable=True)

    scan: Mapped[Scan] = relationship(back_populates="findings")


class ScanDependency(Base):
    """Every direct dependency in a scan (vulnerable or not) with its health data."""

    __tablename__ = "scan_dependencies"

    id: Mapped[int] = mapped_column(primary_key=True)
    scan_id: Mapped[int] = mapped_column(ForeignKey("scans.id"), index=True)
    name: Mapped[str] = mapped_column(String(255))
    spec: Mapped[str] = mapped_column(String(255), default="")  # as declared, e.g. "^4.16.0"
    version: Mapped[str | None] = mapped_column(String(64), nullable=True)  # resolved/minimum
    dev: Mapped[bool] = mapped_column(Boolean, default=False)
    latest_version: Mapped[str | None] = mapped_column(String(64), nullable=True)
    update_type: Mapped[str] = mapped_column(String(16), default="unknown")
    license: Mapped[str | None] = mapped_column(String(255), nullable=True)
    license_status: Mapped[str] = mapped_column(String(16), default="unknown")
    registry_error: Mapped[str | None] = mapped_column(String(255), nullable=True)

    scan: Mapped[Scan] = relationship(back_populates="dependencies")


class ScanGraph(Base):
    """The dependency graph of a scan, stored as JSON ({nodes, edges, truncated_transitive})."""

    __tablename__ = "scan_graphs"

    id: Mapped[int] = mapped_column(primary_key=True)
    scan_id: Mapped[int] = mapped_column(ForeignKey("scans.id"), unique=True)
    data: Mapped[str] = mapped_column(Text, default="{}")

    scan: Mapped[Scan] = relationship(back_populates="graph")
