#!/usr/bin/env python3
"""
Fetch and process real OpenStreetMap (Overpass API) and real DEM elevation
(AWS Terrain Tiles / Terrarium PNG) data for Da Nang, Vietnam into the local
tangent-plane coordinate system defined in src/core/geo.ts and src/core/types.ts.

Outputs in public/data/:
  - terrain.bin    (512x512 little-endian float32, row-major north->south, west->east)
  - terrain.json   (TerrainMeta)
  - water.json     (WaterData)
  - roads.json     (RoadsData)
  - buildings.json (BuildingsData)
  - landuse.json   (LanduseData)
  - pois.json      (PoisData)
"""

from __future__ import annotations

import argparse
import concurrent.futures
import hashlib
import io
import json
import math
import os
import re
import struct
import sys
import time
from collections import defaultdict, deque
from pathlib import Path
from typing import Any, Iterable

import requests
from PIL import Image

# ---------------------------------------------------------------------------
# Projection & bounds — MUST match src/core/geo.ts exactly
# ---------------------------------------------------------------------------
ORIGIN_LAT = 16.06105
ORIGIN_LON = 108.22750

METERS_PER_DEG_LAT = 110660.0
METERS_PER_DEG_LON = 111320.0 * math.cos(math.radians(ORIGIN_LAT))

TERRAIN_BOUNDS = {
    "south": 16.000,
    "north": 16.135,
    "west": 108.175,
    "east": 108.320,
}

CITY_BOUNDS = {
    "south": 16.038,
    "north": 16.098,
    "west": 108.198,
    "east": 108.262,
}

WIDE_BOUNDS = {
    "south": 16.005,
    "north": 16.130,
    "west": 108.180,
    "east": 108.315,
}

SON_TRA_BOUNDS = {
    "south": 16.090,
    "north": 16.130,
    "west": 108.238,
    "east": 108.315,
}

AIRPORT_BOUNDS = {
    "south": 16.030,
    "north": 16.070,
    "west": 108.185,
    "east": 108.215,
}

OVERPASS_ENDPOINTS = [
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass-api.de/api/interpreter",
    "https://lz4.overpass-api.de/api/interpreter",
]

TERRARIUM_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
USER_AGENT = "DaNangSandbox/1.0 (https://localhost/danang-sandbox)"

TERRAIN_WIDTH = 512
TERRAIN_HEIGHT = 512
TERRAIN_ZOOM = 13

DEFAULT_OUT_DIR = Path(__file__).resolve().parent.parent / "public" / "data"
DEFAULT_CACHE_DIR = Path("/tmp/danang_geodata_cache")

# Named CSS colors occasionally found in OSM building:colour
CSS_COLOR_MAP = {
    "white": "#f2f0ea",
    "offwhite": "#ede8dc",
    "cream": "#f2e5c6",
    "beige": "#e4d5b7",
    "yellow": "#ebd07a",
    "lightyellow": "#f4e6a3",
    "orange": "#d98c4a",
    "brown": "#8d6748",
    "red": "#b55246",
    "pink": "#e6a5b0",
    "lightpink": "#f0c2ca",
    "grey": "#9aa0a6",
    "gray": "#9aa0a6",
    "lightgrey": "#c5cad0",
    "lightgray": "#c5cad0",
    "darkgrey": "#5e646c",
    "darkgray": "#5e646c",
    "black": "#35393f",
    "blue": "#5c84ad",
    "lightblue": "#9fc0dd",
    "darkblue": "#2f4e73",
    "green": "#6d9674",
    "lightgreen": "#a3c2a5",
    "terracotta": "#c46d4c",
    "salmon": "#df8c76",
    "tan": "#cfb28c",
    "silver": "#c9cfd6",
    "gold": "#d8b45c",
    "ivory": "#f4f1e6",
    "peach": "#f0bfa0",
}

BRIDGE_HEIGHT_HINTS = [
    ("thuận phước", 20.0),
    ("thuan phuoc", 20.0),
    ("trần thị lý", 11.0),
    ("tran thi ly", 11.0),
    ("rồng", 10.0),
    ("dragon", 10.0),
    ("sông hàn", 9.0),
    ("han river", 9.0),
    ("nguyễn văn trỗi", 8.0),
    ("nguyen van troi", 8.0),
    ("tiên sơn", 9.0),
    ("tien son", 9.0),
    ("nguyễn tri phương", 8.0),
    ("nguyen tri phuong", 8.0),
    ("hòa xuân", 7.0),
    ("hoa xuan", 7.0),
    ("cẩm lệ", 8.0),
    ("cam le", 8.0),
    ("đỏ", 8.0),
    ("tuyên sơn", 8.0),
]

HOTEL_NAME_RE = re.compile(
    r"(hotel|resort|suites|condotel|khách sạn|mường thanh|novotel|hilton|"
    r"intercontinental|four points|hyatt|pullman|sheraton|fusion|sala|"
    r"monarque|à la carte|alacarte|tms|grand|seaview|peninsula|marriott|"
    r"radisson|melia|wyndham|voco|radison|parisian|chicland|stella maris)",
    re.IGNORECASE,
)

RELIGIOUS_NAME_RE = re.compile(
    r"(chùa|nhà thờ|church|cathedral|temple|pagoda|shrine|mosque|miếu|đình|tịnh xá|giáo xứ)",
    re.IGNORECASE,
)


def lat_lon_to_world(lat: float, lon: float) -> tuple[float, float]:
    x = (lon - ORIGIN_LON) * METERS_PER_DEG_LON
    z = -(lat - ORIGIN_LAT) * METERS_PER_DEG_LAT
    return x, z


def world_to_lat_lon(x: float, z: float) -> tuple[float, float]:
    lon = ORIGIN_LON + x / METERS_PER_DEG_LON
    lat = ORIGIN_LAT - z / METERS_PER_DEG_LAT
    return lat, lon


def r1(v: float) -> float:
    return round(v, 1)


def bbox_str(b: dict[str, float]) -> str:
    return f"{b['south']:.6f},{b['west']:.6f},{b['north']:.6f},{b['east']:.6f}"


def stable_hash01(s: str) -> float:
    h = hashlib.md5(s.encode("utf-8")).digest()
    return int.from_bytes(h[:4], "big") / 4294967295.0


def polygon_signed_area(pts: list[tuple[float, float]]) -> float:
    n = len(pts)
    if n < 3:
        return 0.0
    s = 0.0
    for i in range(n):
        x1, z1 = pts[i]
        x2, z2 = pts[(i + 1) % n]
        s += x1 * z2 - x2 * z1
    return 0.5 * s


def polygon_centroid(pts: list[tuple[float, float]]) -> tuple[float, float]:
    n = len(pts)
    if n == 0:
        return 0.0, 0.0
    if n < 3:
        return (sum(p[0] for p in pts) / n, sum(p[1] for p in pts) / n)
    area2 = 0.0
    cx = 0.0
    cz = 0.0
    for i in range(n):
        x1, z1 = pts[i]
        x2, z2 = pts[(i + 1) % n]
        cross = x1 * z2 - x2 * z1
        area2 += cross
        cx += (x1 + x2) * cross
        cz += (z1 + z2) * cross
    if abs(area2) < 1e-6:
        return (sum(p[0] for p in pts) / n, sum(p[1] for p in pts) / n)
    return cx / (3.0 * area2), cz / (3.0 * area2)


def point_in_poly(x: float, z: float, poly: list[tuple[float, float]]) -> bool:
    inside = False
    n = len(poly)
    if n < 3:
        return False
    px, pz = poly[-1]
    for qx, qz in poly:
        if (qz > z) != (pz > z):
            x_int = (px - qx) * (z - qz) / (pz - qz + 1e-18) + qx
            if x < x_int:
                inside = not inside
        px, pz = qx, qz
    return inside


def perp_dist_sq(
    px: float, pz: float, ax: float, az: float, bx: float, bz: float
) -> float:
    dx = bx - ax
    dz = bz - az
    if dx == 0.0 and dz == 0.0:
        ex = px - ax
        ez = pz - az
        return ex * ex + ez * ez
    t = ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz)
    if t < 0.0:
        t = 0.0
    elif t > 1.0:
        t = 1.0
    ex = px - (ax + t * dx)
    ez = pz - (az + t * dz)
    return ex * ex + ez * ez


def rdp_simplify(
    pts: list[tuple[float, float]], tol: float
) -> list[tuple[float, float]]:
    if len(pts) <= 2 or tol <= 0.0:
        return pts
    tol_sq = tol * tol
    keep = [False] * len(pts)
    keep[0] = True
    keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        lo, hi = stack.pop()
        if hi <= lo + 1:
            continue
        ax, az = pts[lo]
        bx, bz = pts[hi]
        max_d = -1.0
        idx = lo
        for i in range(lo + 1, hi):
            d = perp_dist_sq(pts[i][0], pts[i][1], ax, az, bx, bz)
            if d > max_d:
                max_d = d
                idx = i
        if max_d > tol_sq:
            keep[idx] = True
            stack.append((lo, idx))
            stack.append((idx, hi))
    return [p for p, k in zip(pts, keep) if k]


def simplify_ring(
    pts: list[tuple[float, float]], tol: float
) -> list[tuple[float, float]]:
    if len(pts) >= 2 and pts[0] == pts[-1]:
        pts = pts[:-1]
    if len(pts) <= 3:
        return pts
    # Split ring at farthest point from index 0 so RDP handles closed loops cleanly
    x0, z0 = pts[0]
    far_i = 1
    far_d = -1.0
    for i in range(1, len(pts)):
        dx = pts[i][0] - x0
        dz = pts[i][1] - z0
        d = dx * dx + dz * dz
        if d > far_d:
            far_d = d
            far_i = i
    if far_i == 0:
        return pts
    part1 = rdp_simplify(pts[: far_i + 1], tol)
    part2 = rdp_simplify(pts[far_i:] + [pts[0]], tol)
    out = part1[:-1] + part2[:-1]
    # Remove consecutive duplicate rounded points
    cleaned: list[tuple[float, float]] = []
    for p in out:
        rp = (r1(p[0]), r1(p[1]))
        if not cleaned or cleaned[-1] != rp:
            cleaned.append(rp)
    if len(cleaned) >= 2 and cleaned[0] == cleaned[-1]:
        cleaned.pop()
    return cleaned


def round_line(pts: list[tuple[float, float]]) -> list[list[float]]:
    out: list[list[float]] = []
    for x, z in pts:
        rp = [r1(x), r1(z)]
        if not out or out[-1] != rp:
            out.append(rp)
    return out


# ---------------------------------------------------------------------------
# HTTP / Overpass helpers with caching & polite retry
# ---------------------------------------------------------------------------
class OverpassClient:
    def __init__(self, cache_dir: Path, refresh: bool = False):
        self.cache_dir = cache_dir
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        self.refresh = refresh
        self.session = requests.Session()
        self.session.headers.update(
            {
                "User-Agent": USER_AGENT,
                "Accept": "application/json",
            }
        )
        self.last_request_ts = 0.0

    def query(self, cache_key: str, ql: str, min_interval: float = 1.6) -> dict[str, Any]:
        cache_path = self.cache_dir / f"{cache_key}.json"
        if cache_path.exists() and not self.refresh:
            print(f"  [cache] {cache_key}")
            return json.loads(cache_path.read_text(encoding="utf-8"))

        last_err: Exception | None = None
        for attempt in range(6):
            endpoint = OVERPASS_ENDPOINTS[attempt % len(OVERPASS_ENDPOINTS)]
            wait = min_interval - (time.time() - self.last_request_ts)
            if wait > 0:
                time.sleep(wait)
            try:
                print(f"  [fetch] {cache_key} (attempt {attempt + 1}) -> {endpoint}")
                self.last_request_ts = time.time()
                resp = self.session.post(
                    endpoint,
                    data={"data": ql},
                    timeout=180,
                )
                if resp.status_code in (429, 502, 503, 504):
                    backoff = 4.0 * (attempt + 1)
                    print(
                        f"    HTTP {resp.status_code} on {endpoint}, backing off {backoff:.0f}s..."
                    )
                    time.sleep(backoff)
                    last_err = RuntimeError(f"HTTP {resp.status_code}")
                    continue
                resp.raise_for_status()
                data = resp.json()
                if "elements" not in data:
                    raise RuntimeError(f"Unexpected Overpass payload: {list(data.keys())}")
                remark = data.get("remark", "")
                if remark and ("timed out" in remark.lower() or "out of memory" in remark.lower()):
                    raise RuntimeError(f"Overpass remark error: {remark}")
                cache_path.write_text(
                    json.dumps(data, ensure_ascii=False, separators=(",", ":")),
                    encoding="utf-8",
                )
                print(f"    -> {len(data['elements'])} elements")
                return data
            except Exception as exc:
                last_err = exc
                backoff = 3.0 * (attempt + 1)
                print(f"    error: {exc}; retrying in {backoff:.0f}s...")
                time.sleep(backoff)
        raise RuntimeError(f"Overpass query '{cache_key}' failed after retries: {last_err}")


# ---------------------------------------------------------------------------
# OSM geometry & multipolygon assembly
# ---------------------------------------------------------------------------
def build_element_maps(
    elements: list[dict[str, Any]],
) -> tuple[dict[int, tuple[float, float]], dict[int, dict[str, Any]], list[dict[str, Any]]]:
    nodes: dict[int, tuple[float, float]] = {}
    ways: dict[int, dict[str, Any]] = {}
    rels: list[dict[str, Any]] = []
    for el in elements:
        t = el["type"]
        if t == "node":
            nodes[el["id"]] = (el["lat"], el["lon"])
        elif t == "way":
            ways[el["id"]] = el
        elif t == "relation":
            rels.append(el)
    return nodes, ways, rels


def way_to_latlon(
    way: dict[str, Any], nodes: dict[int, tuple[float, float]]
) -> list[tuple[float, float]]:
    out: list[tuple[float, float]] = []
    for nid in way.get("nodes", []):
        pt = nodes.get(nid)
        if pt is not None:
            out.append(pt)
    return out


def stitch_directed_chains(
    node_id_lists: list[list[int]],
) -> list[list[int]]:
    """Stitch directed node-ID polylines preserving exact orientation (used for coastline)."""
    valid = [seq[:] for seq in node_id_lists if len(seq) >= 2]
    starts: dict[int, deque[int]] = defaultdict(deque)
    ends: dict[int, deque[int]] = defaultdict(deque)
    used = [False] * len(valid)
    for i, seq in enumerate(valid):
        starts[seq[0]].append(i)
        ends[seq[-1]].append(i)

    def pop_unused(bucket: dict[int, deque[int]], nid: int) -> int | None:
        dq = bucket.get(nid)
        while dq:
            idx = dq.popleft()
            if not used[idx]:
                return idx
        return None

    chains: list[list[int]] = []
    for i in range(len(valid)):
        if used[i]:
            continue
        used[i] = True
        chain = valid[i][:]
        # Extend forward only (start == chain[-1])
        while True:
            nxt = pop_unused(starts, chain[-1])
            if nxt is None:
                break
            used[nxt] = True
            chain.extend(valid[nxt][1:])
            if chain[0] == chain[-1]:
                break
        # Extend backward only (end == chain[0])
        while chain[0] != chain[-1]:
            prv = pop_unused(ends, chain[0])
            if prv is None:
                break
            used[prv] = True
            chain = valid[prv][:-1] + chain
        chains.append(chain)
    return chains


def stitch_undirected_rings(
    node_id_lists: list[list[int]],
    nodes: dict[int, tuple[float, float]],
) -> list[list[int]]:
    """Stitch OSM multipolygon member ways into closed rings (reversing ways as needed)."""
    rings: list[list[int]] = []
    open_seqs: list[list[int]] = []
    for seq in node_id_lists:
        if len(seq) < 2:
            continue
        if seq[0] == seq[-1]:
            if len(seq) >= 4:
                rings.append(seq[:])
        else:
            open_seqs.append(seq[:])

    if not open_seqs:
        return rings

    adj: dict[int, list[int]] = defaultdict(list)
    for i, seq in enumerate(open_seqs):
        adj[seq[0]].append(i)
        adj[seq[-1]].append(i)
    used = [False] * len(open_seqs)

    for i in range(len(open_seqs)):
        if used[i]:
            continue
        used[i] = True
        chain = open_seqs[i][:]
        changed = True
        while changed and chain[0] != chain[-1]:
            changed = False
            tail = chain[-1]
            for j in adj.get(tail, []):
                if used[j]:
                    continue
                s = open_seqs[j]
                used[j] = True
                if s[0] == tail:
                    chain.extend(s[1:])
                else:
                    chain.extend(reversed(s[:-1]))
                changed = True
                break
            if chain[0] == chain[-1]:
                break
            head = chain[0]
            for j in adj.get(head, []):
                if used[j]:
                    continue
                s = open_seqs[j]
                used[j] = True
                if s[-1] == head:
                    chain = s[:-1] + chain
                else:
                    chain = list(reversed(s[1:])) + chain
                changed = True
                break

        if chain[0] == chain[-1] and len(chain) >= 4:
            rings.append(chain)
        elif len(chain) >= 3:
            # Close tiny gaps (< 25m) caused by clipped relations near bbox edges
            p0 = nodes.get(chain[0])
            p1 = nodes.get(chain[-1])
            if p0 and p1:
                x0, z0 = lat_lon_to_world(*p0)
                x1, z1 = lat_lon_to_world(*p1)
                if math.hypot(x1 - x0, z1 - z0) < 25.0:
                    chain.append(chain[0])
                    rings.append(chain)
    return rings


def nodes_to_world(
    nids: list[int], nodes: dict[int, tuple[float, float]]
) -> list[tuple[float, float]]:
    out: list[tuple[float, float]] = []
    for nid in nids:
        ll = nodes.get(nid)
        if ll is not None:
            out.append(lat_lon_to_world(ll[0], ll[1]))
    return out


# ---------------------------------------------------------------------------
# 1. Fetch Water & Coastline
# ---------------------------------------------------------------------------
def fetch_water(client: OverpassClient) -> tuple[dict[str, Any], list[dict[str, Any]], list[list[tuple[float, float]]]]:
    print("\n=== Fetching Water & Coastline ===")
    b = bbox_str(WIDE_BOUNDS)
    ql = f"""
[out:json][timeout:120];
(
  way["natural"="coastline"]({b});
  way["natural"="water"]({b});
  relation["natural"="water"]({b});
  way["waterway"="riverbank"]({b});
  relation["waterway"="riverbank"]({b});
);
out body;
>;
out skel qt;
"""
    raw = client.query("water_wide", ql)
    nodes, ways, rels = build_element_maps(raw["elements"])

    # Coastlines (keep exact directed order: land on left, sea on right)
    coast_seqs: list[list[int]] = []
    used_as_member: set[int] = set()
    for rel in rels:
        for m in rel.get("members", []):
            if m.get("type") == "way":
                used_as_member.add(m["ref"])

    for wid, w in ways.items():
        tags = w.get("tags", {})
        if tags.get("natural") == "coastline":
            nids = w.get("nodes", [])
            if len(nids) >= 2:
                coast_seqs.append(nids)

    coast_chains = stitch_directed_chains(coast_seqs)
    coastlines_world_raw: list[list[tuple[float, float]]] = []
    coastlines_out: list[list[list[float]]] = []
    for chain in coast_chains:
        pts = nodes_to_world(chain, nodes)
        if len(pts) >= 2:
            coastlines_world_raw.append(pts)
            simp = rdp_simplify(pts, 2.0)
            rounded = round_line(simp)
            if len(rounded) >= 2:
                coastlines_out.append(rounded)

    def classify_water_kind(tags: dict[str, str], area_m2: float) -> str:
        wt = (tags.get("water") or "").lower()
        name = (tags.get("name") or "").lower()
        if wt in ("river", "oxbow") or tags.get("waterway") == "riverbank" or "sông" in name or "river" in name:
            return "river"
        if wt in ("canal", "drain", "ditch", "stream"):
            return "canal"
        if wt in ("basin", "reservoir"):
            return "basin"
        if wt in ("sea", "ocean", "bay"):
            return "ocean"
        if wt in ("lake", "pond", "lagoon"):
            return "lake"
        return "river" if area_m2 > 250000 else "lake"

    polygons_out: list[dict[str, Any]] = []
    polygons_raw: list[dict[str, Any]] = []

    def add_water_poly(
        pid: str,
        tags: dict[str, str],
        outer_pts: list[tuple[float, float]],
        inner_rings_pts: list[list[tuple[float, float]]],
    ) -> None:
        if len(outer_pts) < 3:
            return
        area = abs(polygon_signed_area(outer_pts))
        if area < 150.0:
            return
        # Guard against gigantic ocean/sea relations that span hundreds of km
        if area > 4.0e8 and tags.get("water") in ("sea", "ocean"):
            return
        kind = classify_water_kind(tags, area)
        name = tags.get("name")
        if not name and kind == "river" and point_in_poly(0.0, 0.0, outer_pts):
            name = "Sông Hàn"
        # Ensure outer ring is clipped/checked: keep if intersects TERRAIN_BOUNDS padded
        min_x = min(p[0] for p in outer_pts)
        max_x = max(p[0] for p in outer_pts)
        min_z = min(p[1] for p in outer_pts)
        max_z = max(p[1] for p in outer_pts)
        tmin_x, tmax_z = lat_lon_to_world(TERRAIN_BOUNDS["south"], TERRAIN_BOUNDS["west"])
        tmax_x, tmin_z = lat_lon_to_world(TERRAIN_BOUNDS["north"], TERRAIN_BOUNDS["east"])
        if max_x < tmin_x - 2000 or min_x > tmax_x + 2000 or max_z < tmin_z - 2000 or min_z > tmax_z + 2000:
            return

        outer_simp = simplify_ring(outer_pts, 1.8)
        if len(outer_simp) < 3:
            return
        holes_simp: list[list[tuple[float, float]]] = []
        for ir in inner_rings_pts:
            if abs(polygon_signed_area(ir)) >= 120.0:
                sr = simplify_ring(ir, 1.8)
                if len(sr) >= 3:
                    holes_simp.append(sr)

        # Keep raw copy for accurate terrain rasterization
        polygons_raw.append(
            {
                "id": pid,
                "kind": kind,
                "name": name,
                "outer": outer_pts,
                "holes": inner_rings_pts,
            }
        )
        item: dict[str, Any] = {
            "id": pid,
            "kind": kind,
            "outer": [[p[0], p[1]] for p in outer_simp],
        }
        if name:
            item["name"] = name
        if holes_simp:
            item["holes"] = [[[p[0], p[1]] for p in hr] for hr in holes_simp]
        polygons_out.append(item)

    # Assemble multipolygon relations first
    for rel in rels:
        tags = rel.get("tags", {})
        if tags.get("natural") != "water" and tags.get("waterway") != "riverbank":
            continue
        outer_seqs: list[list[int]] = []
        inner_seqs: list[list[int]] = []
        for m in rel.get("members", []):
            if m.get("type") != "way":
                continue
            w = ways.get(m["ref"])
            if not w or len(w.get("nodes", [])) < 2:
                continue
            role = m.get("role", "outer")
            if role == "inner":
                inner_seqs.append(w["nodes"])
            else:
                outer_seqs.append(w["nodes"])

        outer_rings = [nodes_to_world(r, nodes) for r in stitch_undirected_rings(outer_seqs, nodes)]
        inner_rings = [nodes_to_world(r, nodes) for r in stitch_undirected_rings(inner_seqs, nodes)]
        outer_rings = [r for r in outer_rings if len(r) >= 3 and abs(polygon_signed_area(r)) >= 150.0]
        inner_rings = [r for r in inner_rings if len(r) >= 3 and abs(polygon_signed_area(r)) >= 120.0]

        if not outer_rings:
            continue
        if len(outer_rings) == 1:
            add_water_poly(f"rel/{rel['id']}", tags, outer_rings[0], inner_rings)
        else:
            # Assign each inner ring to its smallest containing outer ring
            outer_areas = [abs(polygon_signed_area(r)) for r in outer_rings]
            buckets: list[list[list[tuple[float, float]]]] = [[] for _ in outer_rings]
            for ir in inner_rings:
                cx, cz = polygon_centroid(ir)
                best_idx = None
                best_area = float("inf")
                for idx, o_ring in enumerate(outer_rings):
                    if outer_areas[idx] < best_area and point_in_poly(cx, cz, o_ring):
                        best_area = outer_areas[idx]
                        best_idx = idx
                if best_idx is not None:
                    buckets[best_idx].append(ir)
            for idx, o_ring in enumerate(outer_rings):
                add_water_poly(f"rel/{rel['id']}_{idx}", tags, o_ring, buckets[idx])

    # Standalone closed ways
    for wid, w in ways.items():
        if wid in used_as_member:
            continue
        tags = w.get("tags", {})
        if tags.get("natural") != "water" and tags.get("waterway") != "riverbank":
            continue
        nids = w.get("nodes", [])
        if len(nids) < 4 or nids[0] != nids[-1]:
            continue
        pts = nodes_to_world(nids[:-1], nodes)
        add_water_poly(f"way/{wid}", tags, pts, [])

    water_data = {
        "polygons": polygons_out,
        "coastlines": coastlines_out,
    }
    print(f"  -> {len(polygons_out)} water polygons, {len(coastlines_out)} coastline chains")
    return water_data, polygons_raw, coastlines_world_raw


# ---------------------------------------------------------------------------
# 2. Fetch Real DEM Terrain & Carve Water
# ---------------------------------------------------------------------------
def lonlat_to_tile_px(lat: float, lon: float, z: int) -> tuple[float, float]:
    n = 1 << z
    tx = (lon + 180.0) / 360.0 * n * 256.0
    lat_rad = math.radians(lat)
    ty = (1.0 - math.asinh(math.tan(lat_rad)) / math.pi) / 2.0 * n * 256.0
    return tx, ty


def rasterize_polygon_mask(
    mask: bytearray,
    width: int,
    height: int,
    min_x: float,
    max_x: float,
    min_z: float,
    max_z: float,
    outer: list[tuple[float, float]],
    holes: list[list[tuple[float, float]]] | None = None,
    val: int = 1,
) -> None:
    """Scanline even-odd rasterizer onto a width x height bytearray."""
    rings = [outer] + (holes if holes else [])
    if len(outer) < 3:
        return
    dx_scale = (width - 1) / (max_x - min_x)
    dz_scale = (height - 1) / (max_z - min_z)

    poly_min_z = min(p[1] for p in outer)
    poly_max_z = max(p[1] for p in outer)
    r0 = max(0, int(math.floor((poly_min_z - min_z) * dz_scale)))
    r1_i = min(height - 1, int(math.ceil((poly_max_z - min_z) * dz_scale)))
    if r0 > r1_i:
        return

    # Precompute edges in grid coords
    edges: list[tuple[float, float, float, float]] = []
    for ring in rings:
        n = len(ring)
        if n < 3:
            continue
        for i in range(n):
            x1, z1 = ring[i]
            x2, z2 = ring[(i + 1) % n]
            gx1 = (x1 - min_x) * dx_scale
            gy1 = (z1 - min_z) * dz_scale
            gx2 = (x2 - min_x) * dx_scale
            gy2 = (z2 - min_z) * dz_scale
            if gy1 == gy2:
                continue
            if gy1 > gy2:
                gx1, gy1, gx2, gy2 = gx2, gy2, gx1, gy1
            edges.append((gx1, gy1, gx2, gy2))

    for row in range(r0, r1_i + 1):
        yc = row + 0.0
        xs: list[float] = []
        for gx1, gy1, gx2, gy2 in edges:
            if gy1 <= yc < gy2:
                t = (yc - gy1) / (gy2 - gy1)
                xs.append(gx1 + t * (gx2 - gx1))
        if len(xs) < 2:
            continue
        xs.sort()
        base = row * width
        for i in range(0, len(xs) - 1, 2):
            c0 = max(0, int(math.ceil(xs[i])))
            c1 = min(width - 1, int(math.floor(xs[i + 1])))
            if c0 <= c1:
                for c in range(c0, c1 + 1):
                    mask[base + c] = val


def draw_line_mask(
    mask: bytearray,
    width: int,
    height: int,
    min_x: float,
    max_x: float,
    min_z: float,
    max_z: float,
    pts: list[tuple[float, float]],
    val: int = 1,
) -> None:
    dx_scale = (width - 1) / (max_x - min_x)
    dz_scale = (height - 1) / (max_z - min_z)
    for i in range(len(pts) - 1):
        x0 = (pts[i][0] - min_x) * dx_scale
        y0 = (pts[i][1] - min_z) * dz_scale
        x1 = (pts[i + 1][0] - min_x) * dx_scale
        y1 = (pts[i + 1][1] - min_z) * dz_scale
        steps = max(1, int(max(abs(x1 - x0), abs(y1 - y0)) * 4.0) + 1)
        for s in range(steps + 1):
            t = s / steps
            fx = x0 + (x1 - x0) * t
            fy = y0 + (y1 - y0) * t
            c = int(round(fx))
            r = int(round(fy))
            if 0 <= c < width and 0 <= r < height:
                mask[r * width + c] = val
            # 4-connected supercover stamp so diagonal lines never leak BFS
            cf = int(math.floor(fx))
            rf = int(math.floor(fy))
            if 0 <= cf < width and 0 <= rf < height:
                mask[rf * width + cf] = val


def build_ocean_mask(
    width: int,
    height: int,
    min_x: float,
    max_x: float,
    min_z: float,
    max_z: float,
    coastlines: list[list[tuple[float, float]]],
    water_polys_raw: list[dict[str, Any]],
) -> tuple[bytearray, bytearray]:
    """
    Build separate ocean_mask and inland_water_mask on the terrain grid using:
      1. Watertight OSM coastline barrier (bridging small tile-edge & river-mouth gaps
         between open directed coastline endpoints) + 4-connected BFS from open sea seeds
      2. Rasterized OSM water polygons (rivers, canals, lakes, basins)
    """
    size = width * height
    barrier = bytearray(size)
    dx_scale = (width - 1) / (max_x - min_x)
    dz_scale = (height - 1) / (max_z - min_z)

    for line in coastlines:
        draw_line_mask(barrier, width, height, min_x, max_x, min_z, max_z, line, 1)

    # Identify open coastline chains (not closed loops) and stitch directed gaps
    # (e.g. east tip of Son Tra ~165m gap and Han River mouth ~1.4km gap) ONLY for the barrier.
    open_lines = [
        line for line in coastlines
        if len(line) >= 2 and math.hypot(line[-1][0] - line[0][0], line[-1][1] - line[0][1]) > 30.0
    ]
    used_ends: set[int] = set()
    used_starts: set[int] = set()
    candidate_gaps: list[tuple[float, int, int]] = []
    pad = 800.0
    for i, li in enumerate(open_lines):
        ex, ez = li[-1]
        if not (min_x - pad <= ex <= max_x + pad and min_z - pad <= ez <= max_z + pad):
            continue
        for j, lj in enumerate(open_lines):
            if i == j:
                continue
            sx, sz = lj[0]
            if not (min_x - pad <= sx <= max_x + pad and min_z - pad <= sz <= max_z + pad):
                continue
            d = math.hypot(sx - ex, sz - ez)
            if d < 2500.0:
                candidate_gaps.append((d, i, j))
    candidate_gaps.sort()
    bridged_gaps = 0
    for d, i, j in candidate_gaps:
        if i in used_ends or j in used_starts:
            continue
        used_ends.add(i)
        used_starts.add(j)
        draw_line_mask(
            barrier, width, height, min_x, max_x, min_z, max_z,
            [open_lines[i][-1], open_lines[j][0]], 1
        )
        bridged_gaps += 1
        print(f"  [ocean-mask] Sealed coastline gap: {d:.0f}m (chain {i} -> {j})")
    if bridged_gaps == 0:
        print("  [ocean-mask] No interior open coastline gaps needed sealing")

    # Mark inland water polygons FIRST so we can also open the river-mouth seam smoothly
    inland_water = bytearray(size)
    ocean = bytearray(size)
    for wp in water_polys_raw:
        if wp["kind"] == "ocean":
            rasterize_polygon_mask(
                ocean, width, height, min_x, max_x, min_z, max_z, wp["outer"], wp["holes"], 1
            )
        else:
            rasterize_polygon_mask(
                inland_water, width, height, min_x, max_x, min_z, max_z, wp["outer"], wp["holes"], 1
            )

    q: deque[int] = deque()

    def try_seed_latlon(lat: float, lon: float) -> None:
        wx, wz = lat_lon_to_world(lat, lon)
        c = max(0, min(width - 1, int(round((wx - min_x) * dx_scale))))
        r = max(0, min(height - 1, int(round((wz - min_z) * dz_scale))))
        idx = r * width + c
        if not barrier[idx] and not ocean[idx]:
            ocean[idx] = 1
            q.append(idx)

    # Strictly open-ocean seeds in East Sea (east edge) & Da Nang Bay (west/NW)
    # Note: Son Tra Peninsula extends north past TERRAIN_BOUNDS.north (up to ~16.146°N)
    # between lon 108.23..108.31, so NEVER place seeds along the north edge there!
    for lat in (16.010, 16.035, 16.060, 16.085, 16.100):
        try_seed_latlon(lat, 108.316)
    try_seed_latlon(16.132, 108.182)
    try_seed_latlon(16.132, 108.205)
    try_seed_latlon(16.105, 108.182)
    try_seed_latlon(16.095, 108.195)
    try_seed_latlon(16.060, 108.270)

    # 4-connected BFS sealed by coastline barrier
    while q:
        idx = q.popleft()
        r, c = divmod(idx, width)
        if r > 0:
            ni = idx - width
            if not ocean[ni] and not barrier[ni]:
                ocean[ni] = 1
                q.append(ni)
        if r + 1 < height:
            ni = idx + width
            if not ocean[ni] and not barrier[ni]:
                ocean[ni] = 1
                q.append(ni)
        if c > 0:
            ni = idx - 1
            if not ocean[ni] and not barrier[ni]:
                ocean[ni] = 1
                q.append(ni)
        if c + 1 < width:
            ni = idx + 1
            if not ocean[ni] and not barrier[ni]:
                ocean[ni] = 1
                q.append(ni)

    # Smoothly convert barrier pixels at the ocean-to-river seam (Han River mouth)
    # into water so boats never hit an invisible 1-cell sandbar exiting into Da Nang Bay.
    for r in range(1, height - 1):
        base = r * width
        for c in range(1, width - 1):
            idx = base + c
            if barrier[idx] and not ocean[idx]:
                adj_ocean = (
                    ocean[idx - 1] or ocean[idx + 1] or ocean[idx - width] or ocean[idx + width]
                )
                adj_inland = (
                    inland_water[idx - 1] or inland_water[idx + 1]
                    or inland_water[idx - width] or inland_water[idx + width]
                )
                if adj_ocean and adj_inland:
                    inland_water[idx] = 1

    return ocean, inland_water


def fetch_terrain(
    cache_dir: Path,
    refresh: bool,
    water_polys_raw: list[dict[str, Any]],
    coastlines_world: list[list[tuple[float, float]]],
) -> tuple[list[float], dict[str, Any]]:
    print("\n=== Fetching Real DEM Terrain (Terrarium z=13) ===")
    tile_dir = cache_dir / "terrarium_tiles"
    tile_dir.mkdir(parents=True, exist_ok=True)

    # Compute pixel bounds covering TERRAIN_BOUNDS
    px_w, px_n = lonlat_to_tile_px(TERRAIN_BOUNDS["north"], TERRAIN_BOUNDS["west"], TERRAIN_ZOOM)
    px_e, px_s = lonlat_to_tile_px(TERRAIN_BOUNDS["south"], TERRAIN_BOUNDS["east"], TERRAIN_ZOOM)

    tx0 = int(math.floor(px_w / 256.0))
    tx1 = int(math.floor(px_e / 256.0))
    ty0 = int(math.floor(px_n / 256.0))
    ty1 = int(math.floor(px_s / 256.0))

    coords = [(tx, ty) for ty in range(ty0, ty1 + 1) for tx in range(tx0, tx1 + 1)]
    print(f"  Need {len(coords)} tiles: x=[{tx0}..{tx1}], y=[{ty0}..{ty1}]")

    def download_tile(coord: tuple[int, int]) -> tuple[int, int, Image.Image]:
        tx, ty = coord
        path = tile_dir / f"{TERRAIN_ZOOM}_{tx}_{ty}.png"
        if not path.exists() or refresh:
            url = TERRARIUM_URL.format(z=TERRAIN_ZOOM, x=tx, y=ty)
            for attempt in range(4):
                try:
                    resp = requests.get(
                        url,
                        headers={"User-Agent": USER_AGENT},
                        timeout=30,
                    )
                    resp.raise_for_status()
                    path.write_bytes(resp.content)
                    break
                except Exception as exc:
                    if attempt == 3:
                        raise RuntimeError(f"Failed tile {url}: {exc}") from exc
                    time.sleep(1.5 * (attempt + 1))
        img = Image.open(path).convert("RGB")
        return tx, ty, img

    mosaic_w = (tx1 - tx0 + 1) * 256
    mosaic_h = (ty1 - ty0 + 1) * 256
    elev_mosaic = [0.0] * (mosaic_w * mosaic_h)

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        for tx, ty, img in pool.map(download_tile, coords):
            ox = (tx - tx0) * 256
            oy = (ty - ty0) * 256
            pixels = img.tobytes()
            for r in range(256):
                row_base = (oy + r) * mosaic_w + ox
                pbase = r * 256 * 3
                for c in range(256):
                    red = pixels[pbase + c * 3]
                    grn = pixels[pbase + c * 3 + 1]
                    blu = pixels[pbase + c * 3 + 2]
                    elev_mosaic[row_base + c] = (red * 256.0 + grn + blu / 256.0) - 32768.0

    # Local world bounds of TERRAIN_BOUNDS
    min_x, max_z = lat_lon_to_world(TERRAIN_BOUNDS["south"], TERRAIN_BOUNDS["west"])
    max_x, min_z = lat_lon_to_world(TERRAIN_BOUNDS["north"], TERRAIN_BOUNDS["east"])

    # Resample bilinearly onto TERRAIN_WIDTH x TERRAIN_HEIGHT (row 0 = north/minZ, col 0 = west/minX)
    grid = [0.0] * (TERRAIN_WIDTH * TERRAIN_HEIGHT)
    origin_px_x = tx0 * 256.0
    origin_px_y = ty0 * 256.0

    for row in range(TERRAIN_HEIGHT):
        frac_z = row / (TERRAIN_HEIGHT - 1)
        wz = min_z + frac_z * (max_z - min_z)
        lat = ORIGIN_LAT - wz / METERS_PER_DEG_LAT
        for col in range(TERRAIN_WIDTH):
            frac_x = col / (TERRAIN_WIDTH - 1)
            wx = min_x + frac_x * (max_x - min_x)
            lon = ORIGIN_LON + wx / METERS_PER_DEG_LON
            gpx, gpy = lonlat_to_tile_px(lat, lon, TERRAIN_ZOOM)
            mx = max(0.0, min(mosaic_w - 1.001, gpx - origin_px_x))
            my = max(0.0, min(mosaic_h - 1.001, gpy - origin_px_y))
            ix = int(mx)
            iy = int(my)
            fx = mx - ix
            fy = my - iy
            i00 = iy * mosaic_w + ix
            v00 = elev_mosaic[i00]
            v10 = elev_mosaic[i00 + 1]
            v01 = elev_mosaic[i00 + mosaic_w]
            v11 = elev_mosaic[i00 + mosaic_w + 1]
            val = (
                v00 * (1.0 - fx) * (1.0 - fy)
                + v10 * fx * (1.0 - fy)
                + v01 * (1.0 - fx) * fy
                + v11 * fx * fy
            )
            grid[row * TERRAIN_WIDTH + col] = val

    raw_min = min(grid)
    raw_max = max(grid)
    print(f"  Raw DEM range: min={raw_min:.1f}m, max={raw_max:.1f}m")

    # Build real OSM ocean & inland water masks
    ocean_mask, inland_mask = build_ocean_mask(
        TERRAIN_WIDTH, TERRAIN_HEIGHT, min_x, max_x, min_z, max_z, coastlines_world, water_polys_raw
    )
    ocean_cells = sum(ocean_mask)
    inland_cells = sum(inland_mask)
    total_cells = TERRAIN_WIDTH * TERRAIN_HEIGHT
    print(
        f"  Water mask: ocean={ocean_cells} ({100*ocean_cells/total_cells:.1f}%), "
        f"inland={inland_cells} ({100*inland_cells/total_cells:.1f}%)"
    )

    # Sanity-check ocean mask against known open sea and known land points!
    def sample_mask(m: bytearray, lat: float, lon: float) -> int:
        wx, wz = lat_lon_to_world(lat, lon)
        c = max(0, min(TERRAIN_WIDTH - 1, int(round((wx - min_x) / (max_x - min_x) * (TERRAIN_WIDTH - 1)))))
        r = max(0, min(TERRAIN_HEIGHT - 1, int(round((wz - min_z) / (max_z - min_z) * (TERRAIN_HEIGHT - 1)))))
        return m[r * TERRAIN_WIDTH + c]

    # If ocean flood-fill somehow leaked onto downtown or failed to cover East Sea, log loudly
    checks = [
        ("Hai Chau (land)", 16.0666, 108.2233, 0),
        ("Airport (land)", 16.0535, 108.2022, 0),
        ("Son Tra Peak (land)", 16.1200, 108.2600, 0),
        ("My Khe East Sea (ocean)", 16.0598, 108.2650, 1),
        ("Da Nang Bay (ocean)", 16.0950, 108.2000, 1),
    ]
    for label, lat, lon, expected in checks:
        got = sample_mask(ocean_mask, lat, lon)
        if got != expected:
            print(f"  [WARN] Ocean mask check '{label}': got={got}, expected={expected}")

    # Compute distance-to-land (up to 6 cells) for smooth coastal bathymetry
    land_mask = bytearray(total_cells)
    water_mask = bytearray(total_cells)
    for i in range(total_cells):
        if ocean_mask[i] or inland_mask[i]:
            water_mask[i] = 1
        else:
            land_mask[i] = 1

    # Multi-source BFS from land into water for smooth beach/bank depth ramp
    dist_from_land = [99] * total_cells
    dq: deque[int] = deque()
    for i in range(total_cells):
        if land_mask[i]:
            dist_from_land[i] = 0
            dq.append(i)
    while dq:
        idx = dq.popleft()
        d = dist_from_land[idx]
        if d >= 6:
            continue
        r, c = divmod(idx, TERRAIN_WIDTH)
        for nr, nc in ((r - 1, c), (r + 1, c), (r, c - 1), (r, c + 1)):
            if 0 <= nr < TERRAIN_HEIGHT and 0 <= nc < TERRAIN_WIDTH:
                ni = nr * TERRAIN_WIDTH + nc
                if dist_from_land[ni] > d + 1:
                    dist_from_land[ni] = d + 1
                    dq.append(ni)

    # Smooth carving:
    # - Ocean & inland water strictly <= -0.5m (ramping smoothly deeper away from shore)
    # - Land cells kept realistic; prevent noisy 0/-1m Terrarium artifacts on coastal streets/beaches
    out_grid = [0.0] * total_cells
    for i in range(total_cells):
        h = grid[i]
        if ocean_mask[i]:
            d = dist_from_land[i]
            # Smooth East Sea / Bay depth ramp so WaterSystem shows gorgeous turquoise shallows -> deep blue
            target_ceil = -0.65 if d <= 1 else -1.5 if d == 2 else -2.8 if d == 3 else -4.5 if d == 4 else -6.5
            # Allow genuine deeper Terrarium bathymetry if present
            out_grid[i] = max(-25.0, min(h, target_ceil))
        elif inland_mask[i]:
            d = dist_from_land[i]
            target_ceil = -0.8 if d <= 1 else -1.8 if d == 2 else -2.6
            out_grid[i] = max(-8.0, min(h, target_ceil))
        else:
            # Keep land strictly above sea level so flat urban coastal plain never z-fights water
            if h < 0.35:
                out_grid[i] = 0.35
            else:
                out_grid[i] = h

    # Light single-pass smoothing ONLY on shallow coastal land edge? Actually leave Son Tra cliffs sharp
    # and gently fix isolated 1-cell spikes on water boundaries by averaging water cells softly once
    smoothed = out_grid[:]
    for r in range(1, TERRAIN_HEIGHT - 1):
        base = r * TERRAIN_WIDTH
        for c in range(1, TERRAIN_WIDTH - 1):
            idx = base + c
            if ocean_mask[idx] or inland_mask[idx]:
                s = out_grid[idx] * 2.0
                w = 2.0
                for ni in (idx - 1, idx + 1, idx - TERRAIN_WIDTH, idx + TERRAIN_WIDTH):
                    if ocean_mask[ni] or inland_mask[ni]:
                        s += out_grid[ni]
                        w += 1.0
                smoothed[idx] = min(-0.55, s / w)

    # Check key locations
    def sample_elev(lat: float, lon: float) -> float:
        wx, wz = lat_lon_to_world(lat, lon)
        c = max(0, min(TERRAIN_WIDTH - 1, int(round((wx - min_x) / (max_x - min_x) * (TERRAIN_WIDTH - 1)))))
        r = max(0, min(TERRAIN_HEIGHT - 1, int(round((wz - min_z) / (max_z - min_z) * (TERRAIN_HEIGHT - 1)))))
        return smoothed[r * TERRAIN_WIDTH + c]

    # Son Tra max elevation
    sontra_max = -999.0
    marble_max = -999.0
    for r in range(TERRAIN_HEIGHT):
        wz = min_z + (r / (TERRAIN_HEIGHT - 1)) * (max_z - min_z)
        lat = ORIGIN_LAT - wz / METERS_PER_DEG_LAT
        for c in range(TERRAIN_WIDTH):
            wx = min_x + (c / (TERRAIN_WIDTH - 1)) * (max_x - min_x)
            lon = ORIGIN_LON + wx / METERS_PER_DEG_LON
            e = smoothed[r * TERRAIN_WIDTH + c]
            if 16.095 <= lat <= 16.135 and 108.235 <= lon <= 108.315:
                if e > sontra_max:
                    sontra_max = e
            if 16.000 <= lat <= 16.012 and 108.255 <= lon <= 108.272:
                if e > marble_max:
                    marble_max = e

    min_elev = min(smoothed)
    max_elev = max(smoothed)
    print(f"  Final DEM range: min={min_elev:.2f}m, max={max_elev:.2f}m")
    print(f"  Son Tra max: {sontra_max:.1f}m | Marble Mountains max: {marble_max:.1f}m")
    print(
        f"  Samples: Dragon Bridge={sample_elev(16.06105, 108.22750):.2f}m, "
        f"Hai Chau={sample_elev(16.0666, 108.2233):.2f}m, "
        f"Airport={sample_elev(16.0535, 108.2022):.2f}m, "
        f"My Khe beach={sample_elev(16.0598, 108.2480):.2f}m, "
        f"East Sea={sample_elev(16.0598, 108.2650):.2f}m"
    )

    meta = {
        "width": TERRAIN_WIDTH,
        "height": TERRAIN_HEIGHT,
        "minX": round(min_x, 2),
        "maxX": round(max_x, 2),
        "minZ": round(min_z, 2),
        "maxZ": round(max_z, 2),
        "minElev": round(min_elev, 2),
        "maxElev": round(max_elev, 2),
        "bounds": dict(TERRAIN_BOUNDS),
        "source": f"AWS Terrain Tiles (Terrarium z={TERRAIN_ZOOM}) + OSM water/coastline carving",
    }
    return smoothed, meta


# ---------------------------------------------------------------------------
# 3. Fetch Roads & Airport Runways
# ---------------------------------------------------------------------------
def parse_float_tag(raw: str | None) -> float | None:
    if not raw:
        return None
    m = re.search(r"[-+]?\d+(?:\.\d+)?", raw.replace(",", "."))
    if not m:
        return None
    return float(m.group(0))


def infer_bridge_height(name: str, cls: str) -> float:
    low = name.lower()
    for needle, h in BRIDGE_HEIGHT_HINTS:
        if needle in low:
            return h
    if cls in ("motorway", "trunk", "primary"):
        return 6.0
    return 4.5


def fetch_roads(client: OverpassClient) -> dict[str, Any]:
    print("\n=== Fetching Roads & Airport Runways ===")
    bc = bbox_str(CITY_BOUNDS)
    bw = bbox_str(WIDE_BOUNDS)
    bs = bbox_str(SON_TRA_BOUNDS)
    ba = bbox_str(AIRPORT_BOUNDS)

    ql_city = f"""
[out:json][timeout:120];
(
  way["highway"~"^(motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|unclassified|residential|living_street|service|pedestrian|footway)$"]({bc});
);
out body;
>;
out skel qt;
"""
    ql_wide = f"""
[out:json][timeout:120];
(
  way["highway"~"^(motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|unclassified)$"]({bw});
  way["highway"~"^(residential|service|track)$"]({bs});
  way["aeroway"~"^(runway|taxiway)$"]({ba});
);
out body;
>;
out skel qt;
"""
    raw_city = client.query("roads_city", ql_city)
    raw_wide = client.query("roads_wide_sontra_airport", ql_wide)

    # Merge node dictionaries & deduplicate ways by ID
    nodes: dict[int, tuple[float, float]] = {}
    ways_by_id: dict[int, dict[str, Any]] = {}
    for raw in (raw_city, raw_wide):
        for el in raw["elements"]:
            if el["type"] == "node":
                nodes[el["id"]] = (el["lat"], el["lon"])
            elif el["type"] == "way":
                ways_by_id[el["id"]] = el

    cls_map = {
        "motorway": "motorway",
        "motorway_link": "motorway",
        "trunk": "trunk",
        "trunk_link": "trunk",
        "primary": "primary",
        "primary_link": "primary",
        "secondary": "secondary",
        "secondary_link": "secondary",
        "tertiary": "tertiary",
        "tertiary_link": "tertiary",
        "unclassified": "tertiary",
        "residential": "residential",
        "living_street": "residential",
        "service": "service",
        "track": "service",
        "pedestrian": "footway",
        "footway": "footway",
    }
    default_widths = {
        "motorway": 18.0,
        "trunk": 16.0,
        "primary": 14.0,
        "secondary": 11.0,
        "tertiary": 9.0,
        "residential": 6.5,
        "service": 4.5,
        "footway": 3.5,
        "runway": 45.0,
    }

    promenade_re = re.compile(
        r"(bạch đằng|bach dang|võ nguyên giáp|vo nguyen giap|trần hưng đạo|tran hung dao|"
        r"như nguyệt|nhu nguyet|hoàng sa|hoang sa|trường sa|truong sa|cầu rồng|phạm văn đồng|"
        r"nguyễn tất thành|tình yêu|love)",
        re.IGNORECASE,
    )

    roads: list[dict[str, Any]] = []
    for wid, w in ways_by_id.items():
        tags = w.get("tags", {})
        if tags.get("area") == "yes":
            continue
        aero = tags.get("aeroway")
        hw = tags.get("highway")
        name = (tags.get("name") or "").strip()

        if aero == "runway":
            cls = "runway"
        elif aero == "taxiway":
            cls = "service"
        elif hw in cls_map:
            cls = cls_map[hw]
        else:
            continue

        # Trim noisy minor parking aisles / tiny unnamed footways to keep payload compact & crisp
        if hw == "service":
            srv = tags.get("service", "")
            if srv in ("parking_aisle", "driveway") and not name:
                continue
        if hw in ("footway", "pedestrian") and not name:
            # Keep coastal/riverfront promenades (near Han River banks or My Khe beach)
            pts_check = way_to_latlon(w, nodes)
            if not pts_check:
                continue
            avg_lat = sum(p[0] for p in pts_check) / len(pts_check)
            avg_lon = sum(p[1] for p in pts_check) / len(pts_check)
            on_bach_dang = 16.045 <= avg_lat <= 16.085 and 108.222 <= avg_lon <= 108.232
            on_my_khe = 16.040 <= avg_lat <= 16.090 and 108.245 <= avg_lon <= 108.252
            if not (on_bach_dang or on_my_khe):
                continue
        if hw == "footway" and name and not promenade_re.search(name):
            # Still keep bridge footways
            if tags.get("bridge") not in ("yes", "arch", "suspension", "viaduct"):
                continue

        pts_world = nodes_to_world(w.get("nodes", []), nodes)
        if len(pts_world) < 2:
            continue

        # Drop tiny stub segments (< 4m) unless named or bridge
        total_len = sum(
            math.hypot(pts_world[i + 1][0] - pts_world[i][0], pts_world[i + 1][1] - pts_world[i][1])
            for i in range(len(pts_world) - 1)
        )
        is_bridge = tags.get("bridge") in (
            "yes",
            "viaduct",
            "arch",
            "suspension",
            "cantilever",
            "swing",
            "cable_stayed",
            "movable",
        ) or ("cầu " in name.lower())
        if total_len < 4.0 and not is_bridge and not name:
            continue

        # Simplify > 1.5m tolerance (slightly tighter for runways/bridges)
        tol = 1.0 if cls == "runway" else 1.5
        simp = rdp_simplify(pts_world, tol)
        rounded = round_line(simp)
        if len(rounded) < 2:
            continue

        # Width
        w_val = parse_float_tag(tags.get("width"))
        if aero == "taxiway":
            width = w_val if (w_val and 8.0 <= w_val <= 40.0) else 18.0
        elif cls == "runway":
            width = w_val if (w_val and 25.0 <= w_val <= 70.0) else 45.0
        elif w_val and 2.0 <= w_val <= 40.0:
            width = w_val
        else:
            width = default_widths[cls]
            lanes = parse_float_tag(tags.get("lanes"))
            if lanes and 1.0 <= lanes <= 10.0 and cls not in ("footway", "service"):
                width = max(width, lanes * 3.4)

        feat: dict[str, Any] = {
            "id": f"way/{wid}",
            "cls": cls,
            "width": round(width, 1),
            "points": rounded,
        }
        if name:
            feat["name"] = name
        if is_bridge:
            feat["bridge"] = True
            feat["bridgeHeight"] = infer_bridge_height(name, cls)
        if tags.get("oneway") in ("yes", "1", "true"):
            feat["oneway"] = True
        roads.append(feat)

    # Sort major roads last/first doesn't hurt; sorting by importance makes inspection clean
    order = {
        "runway": 0,
        "motorway": 1,
        "trunk": 2,
        "primary": 3,
        "secondary": 4,
        "tertiary": 5,
        "residential": 6,
        "service": 7,
        "footway": 8,
    }
    roads.sort(key=lambda r: (order.get(r["cls"], 9), 0 if r.get("bridge") else 1, r["id"]))

    cls_counts: dict[str, int] = defaultdict(int)
    bridges_count = 0
    for r in roads:
        cls_counts[r["cls"]] += 1
        if r.get("bridge"):
            bridges_count += 1
    print(f"  -> {len(roads)} roads ({bridges_count} bridges), counts={dict(cls_counts)}")
    return {"roads": roads}


# ---------------------------------------------------------------------------
# 4. Fetch Buildings (tiled 3x3 over CITY_BOUNDS)
# ---------------------------------------------------------------------------
def parse_hex_color(raw: str | None) -> str | None:
    if not raw:
        return None
    s = raw.strip().lower()
    if re.fullmatch(r"#[0-9a-f]{6}", s):
        return s
    if re.fullmatch(r"#[0-9a-f]{3}", s):
        return f"#{s[1]}{s[1]}{s[2]}{s[2]}{s[3]}{s[3]}"
    return CSS_COLOR_MAP.get(s)


def classify_building(
    tags: dict[str, str],
    area: float,
    aspect: float,
    lat: float,
    lon: float,
) -> str:
    b = (tags.get("building") or "").lower()
    amenity = (tags.get("amenity") or "").lower()
    tourism = (tags.get("tourism") or "").lower()
    name = (tags.get("name") or "").strip()
    aeroway = (tags.get("aeroway") or "").lower()

    if (
        amenity == "place_of_worship"
        or b in ("church", "cathedral", "temple", "pagoda", "shrine", "mosque", "chapel")
        or (name and RELIGIOUS_NAME_RE.search(name))
    ):
        return "religious"

    if (
        aeroway == "terminal"
        or b in (
            "public",
            "civic",
            "government",
            "hospital",
            "school",
            "university",
            "college",
            "kindergarten",
            "stadium",
            "grandstand",
            "train_station",
            "transportation",
            "terminal",
            "museum",
            "library",
            "courthouse",
            "townhall",
            "fire_station",
            "police",
            "sports_centre",
        )
        or amenity in (
            "hospital",
            "clinic",
            "school",
            "university",
            "college",
            "townhall",
            "courthouse",
            "museum",
            "library",
            "police",
            "fire_station",
            "community_centre",
            "marketplace",
            "public_building",
        )
    ):
        return "civic"

    if (
        tourism in ("hotel", "resort", "hostel", "guest_house", "motel", "apartment")
        or b == "hotel"
        or (name and HOTEL_NAME_RE.search(name))
    ):
        return "hotel"

    if (
        b in ("industrial", "warehouse", "factory", "hangar", "manufacture", "garage", "garages", "shed", "roof", "storage_tank", "carport")
        or aeroway == "hangar"
    ):
        return "industrial"

    # Coastal high-rise hotel corridor along Võ Nguyên Giáp / Trường Sa (My Khe / Pham Van Dong)
    on_beach_strip = (16.038 <= lat <= 16.086) and (108.2430 <= lon <= 108.2505)
    # Han River waterfront hotel/tower corridor (Bạch Đằng / Trần Hưng Đạo)
    on_riverfront_west = (16.050 <= lat <= 16.084) and (108.2195 <= lon <= 108.2256)
    on_riverfront_east = (16.052 <= lat <= 16.084) and (108.2292 <= lon <= 108.2345)

    if on_beach_strip and area >= 220.0:
        return "hotel"
    if (on_riverfront_west or on_riverfront_east) and area >= 360.0 and b in ("yes", "commercial", "apartments"):
        return "hotel" if on_riverfront_east or (on_riverfront_west and area >= 500.0) else "commercial"

    if (
        b in ("commercial", "retail", "office", "supermarket", "mall", "kiosk", "bank")
        or tags.get("shop")
        or tags.get("office")
        or amenity in ("bank", "restaurant", "cafe", "bar", "pub", "cinema", "theatre", "mall", "supermarket")
    ):
        return "commercial"

    if b in ("terrace", "townhouse", "shophouse", "shop"):
        return "shophouse"

    # Iconic Vietnamese narrow elongated "nhà ống" shophouses in dense urban core
    in_urban_core = (16.040 <= lat <= 16.088) and (108.208 <= lon <= 108.248)
    if in_urban_core and 32.0 <= area <= 260.0 and aspect >= 1.65 and b in ("yes", "house", "residential", ""):
        return "shophouse"

    return "residential"


def estimate_building_height(
    bid: str,
    tags: dict[str, str],
    style: str,
    area: float,
    lat: float,
    lon: float,
) -> float:
    h_raw = parse_float_tag(tags.get("height"))
    if h_raw is not None and 2.8 <= h_raw <= 260.0:
        return round(h_raw, 1)

    levels = parse_float_tag(tags.get("building:levels"))
    roof_levels = parse_float_tag(tags.get("roof:levels")) or 0.0
    if levels is not None and 1.0 <= levels <= 80.0:
        per_floor = 3.6 if style in ("hotel", "commercial", "civic") else 3.3
        est = levels * per_floor + roof_levels * 2.5 + 0.8
        return round(max(3.5, min(220.0, est)), 1)

    rng = stable_hash01(bid)
    on_beach_strip = (16.038 <= lat <= 16.086) and (108.2430 <= lon <= 108.2505)
    on_riverfront = (16.050 <= lat <= 16.084) and (108.2195 <= lon <= 108.2345)
    in_airport = (16.040 <= lat <= 16.063) and (108.198 <= lon <= 108.213)
    b = (tags.get("building") or "").lower()

    if style == "hotel":
        if on_beach_strip:
            if area >= 650:
                return round(42.0 + rng * 58.0, 1)  # 42-100m flagship beach towers
            if area >= 280:
                return round(24.0 + rng * 40.0, 1)  # 24-64m coastal hotels
            return round(14.0 + rng * 18.0, 1)
        if on_riverfront:
            if area >= 550:
                return round(34.0 + rng * 52.0, 1)
            return round(18.0 + rng * 26.0, 1)
        if area >= 500:
            return round(22.0 + rng * 32.0, 1)
        if area >= 200:
            return round(13.0 + rng * 18.0, 1)
        return round(9.5 + rng * 10.0, 1)

    if style == "commercial":
        if on_riverfront and area >= 400:
            return round(20.0 + rng * 38.0, 1)
        if area >= 1200:
            return round(14.0 + rng * 18.0, 1)
        if area >= 400:
            return round(10.0 + rng * 16.0, 1)
        return round(7.5 + rng * 9.0, 1)

    if style == "civic":
        if tags.get("aeroway") == "terminal" or (in_airport and area >= 2000):
            return 14.5
        if area >= 1200:
            return round(10.0 + rng * 12.0, 1)
        return round(7.0 + rng * 8.0, 1)

    if style == "religious":
        return round(8.5 + rng * 9.5, 1)

    if style == "industrial":
        if tags.get("aeroway") == "hangar" or (in_airport and area >= 800):
            return round(11.0 + rng * 4.0, 1)
        return round(6.0 + rng * 6.5, 1)

    if style == "shophouse":
        # Classic Da Nang 2–5 story nhà ống
        floors = 2 + int(rng * 3.6)  # 2, 3, 4, or 5
        if on_riverfront or on_beach_strip:
            floors = max(floors, 3 + int(rng * 3.0))
        return round(floors * 3.3 + 0.8, 1)

    # residential
    if b == "apartments" and area >= 300:
        return round(18.0 + rng * 34.0, 1)
    if area >= 400:
        return round(8.0 + rng * 10.0, 1)
    if area >= 140:
        return round(6.5 + rng * 7.5, 1)
    return round(4.2 + rng * 6.5, 1)


def approx_aspect_ratio(pts: list[tuple[float, float]]) -> float:
    # Fast oriented-bounding-box proxy using longest edge angle
    n = len(pts)
    if n < 3:
        return 1.0
    best_len2 = 0.0
    ux, uz = 1.0, 0.0
    for i in range(n):
        x1, z1 = pts[i]
        x2, z2 = pts[(i + 1) % n]
        dx = x2 - x1
        dz = z2 - z1
        l2 = dx * dx + dz * dz
        if l2 > best_len2:
            best_len2 = l2
            l = math.sqrt(l2)
            ux, uz = dx / l, dz / l
    vx, vz = -uz, ux
    min_u = min_v = float("inf")
    max_u = max_v = float("-inf")
    for x, z in pts:
        u = x * ux + z * uz
        v = x * vx + z * vz
        if u < min_u:
            min_u = u
        if u > max_u:
            max_u = u
        if v < min_v:
            min_v = v
        if v > max_v:
            max_v = v
    du = max(0.5, max_u - min_u)
    dv = max(0.5, max_v - min_v)
    return max(du, dv) / min(du, dv)


def fetch_buildings(client: OverpassClient, max_buildings: int = 18000) -> dict[str, Any]:
    print("\n=== Fetching Buildings (3x3 tiled over CITY_BOUNDS) ===")
    s, n = CITY_BOUNDS["south"], CITY_BOUNDS["north"]
    w, e = CITY_BOUNDS["west"], CITY_BOUNDS["east"]
    rows, cols = 3, 3
    nodes: dict[int, tuple[float, float]] = {}
    ways: dict[int, dict[str, Any]] = {}
    rels: dict[int, dict[str, Any]] = {}

    for r in range(rows):
        lat0 = s + (n - s) * (r / rows)
        lat1 = s + (n - s) * ((r + 1) / rows)
        for c in range(cols):
            lon0 = w + (e - w) * (c / cols)
            lon1 = w + (e - w) * ((c + 1) / cols)
            tb = bbox_str({"south": lat0, "north": lat1, "west": lon0, "east": lon1})
            ql = f"""
[out:json][timeout:120];
(
  way["building"]({tb});
  relation["building"]({tb});
);
out body;
>;
out skel qt;
"""
            raw = client.query(f"buildings_r{r}_c{c}", ql)
            for el in raw["elements"]:
                t = el["type"]
                if t == "node":
                    nodes[el["id"]] = (el["lat"], el["lon"])
                elif t == "way":
                    ways[el["id"]] = el
                elif t == "relation":
                    rels[el["id"]] = el

    print(f"  Raw unique building ways={len(ways)}, rels={len(rels)}")

    used_in_rel: set[int] = set()
    for rel in rels.values():
        for m in rel.get("members", []):
            if m.get("type") == "way":
                used_in_rel.add(m["ref"])

    candidates: list[tuple[float, dict[str, Any]]] = []

    def score_and_add(bid: str, tags: dict[str, str], pts_world: list[tuple[float, float]]) -> None:
        if len(pts_world) < 3:
            return
        area = abs(polygon_signed_area(pts_world))
        if area < 8.0 or area > 250000.0:
            return
        simp = simplify_ring(pts_world, 0.7)
        if len(simp) < 3:
            return
        simp_area = abs(polygon_signed_area(simp))
        if simp_area < 8.0:
            return

        cx, cz = polygon_centroid(simp)
        lat, lon = world_to_lat_lon(cx, cz)
        # Keep only within CITY_BOUNDS (small margin for edge tiles)
        if not (s - 0.002 <= lat <= n + 0.002 and w - 0.002 <= lon <= e + 0.002):
            return

        aspect = approx_aspect_ratio(simp)
        style = classify_building(tags, simp_area, aspect, lat, lon)
        height = estimate_building_height(bid, tags, style, simp_area, lat, lon)
        name = (tags.get("name") or "").strip()
        color = parse_hex_color(tags.get("building:colour") or tags.get("building:color"))

        # Priority score so if > max_buildings we keep the richest Da Nang core skyline
        score = math.log1p(simp_area) * 10.0
        if name:
            score += 60.0
        if tags.get("height") or tags.get("building:levels"):
            score += 55.0
        if style in ("hotel", "civic", "religious"):
            score += 45.0
        elif style == "commercial":
            score += 28.0
        # Core priority: Hai Chau waterfront, Son Tra / An Hai / Phuoc My, My Khe strip, airport
        d_bridge = math.hypot(cx, cz)
        if d_bridge < 2500:
            score += 40.0
        elif d_bridge < 4500:
            score += 20.0
        if (16.038 <= lat <= 16.086) and (108.243 <= lon <= 108.251):
            score += 38.0  # My Khe hotel strip
        if (16.050 <= lat <= 16.084) and (108.219 <= lon <= 108.234):
            score += 32.0  # Bạch Đằng & Trần Hưng Đạo riverfront
        if (16.046 <= lat <= 16.060) and (108.198 <= lon <= 108.212):
            score += 35.0  # Airport terminal area

        feat: dict[str, Any] = {
            "id": bid,
            "style": style,
            "height": height,
            "footprint": [[p[0], p[1]] for p in simp],
        }
        if name:
            feat["name"] = name
        if color:
            feat["color"] = color
        candidates.append((score, feat))

    # Relations
    for rid, rel in rels.items():
        tags = rel.get("tags", {})
        outer_seqs: list[list[int]] = []
        for m in rel.get("members", []):
            if m.get("type") == "way" and m.get("role", "outer") in ("outer", ""):
                mw = ways.get(m["ref"])
                if mw and len(mw.get("nodes", [])) >= 2:
                    outer_seqs.append(mw["nodes"])
        outer_rings = stitch_undirected_rings(outer_seqs, nodes)
        for idx, ring in enumerate(outer_rings):
            pts = nodes_to_world(ring[:-1], nodes)
            bid = f"rel/{rid}" if len(outer_rings) == 1 else f"rel/{rid}_{idx}"
            score_and_add(bid, tags, pts)

    # Ways
    for wid, way in ways.items():
        if wid in used_in_rel:
            continue
        tags = way.get("tags", {})
        if not tags.get("building"):
            continue
        nids = way.get("nodes", [])
        if len(nids) < 4 or nids[0] != nids[-1]:
            continue
        pts = nodes_to_world(nids[:-1], nodes)
        score_and_add(f"way/{wid}", tags, pts)

    total_valid = len(candidates)
    if total_valid > max_buildings:
        candidates.sort(key=lambda item: item[0], reverse=True)
        candidates = candidates[:max_buildings]
    buildings = [item[1] for item in candidates]

    style_counts: dict[str, int] = defaultdict(int)
    max_h = 0.0
    for b in buildings:
        style_counts[b["style"]] += 1
        if b["height"] > max_h:
            max_h = b["height"]
    print(
        f"  -> kept {len(buildings)} / {total_valid} valid buildings "
        f"(max height={max_h:.1f}m), styles={dict(style_counts)}"
    )
    return {"buildings": buildings}


# ---------------------------------------------------------------------------
# 5. Fetch Landuse (Beaches, Parks, Forests, Airport, Piers, Plazas)
# ---------------------------------------------------------------------------
def fetch_landuse(client: OverpassClient) -> dict[str, Any]:
    print("\n=== Fetching Landuse ===")
    b = bbox_str(WIDE_BOUNDS)
    ql = f"""
[out:json][timeout:120];
(
  way["natural"~"^(beach|wood)$"]({b});
  relation["natural"~"^(beach|wood)$"]({b});
  way["landuse"~"^(forest|grass|meadow|recreation_ground|commercial|retail|residential)$"]({b});
  relation["landuse"~"^(forest|recreation_ground)$"]({b});
  way["leisure"~"^(park|garden|pitch)$"]({b});
  relation["leisure"="park"]({b});
  way["aeroway"~"^(apron|aerodrome)$"]({b});
  way["man_made"="pier"]({b});
  way["place"="square"]({b});
  way["highway"="pedestrian"]["area"="yes"]({b});
);
out body;
>;
out skel qt;
"""
    raw = client.query("landuse_wide", ql)
    nodes, ways, rels = build_element_maps(raw["elements"])

    used_in_rel: set[int] = set()
    for rel in rels:
        for m in rel.get("members", []):
            if m.get("type") == "way":
                used_in_rel.add(m["ref"])

    def classify_landuse(tags: dict[str, str]) -> str | None:
        nat = tags.get("natural", "")
        lu = tags.get("landuse", "")
        ls = tags.get("leisure", "")
        ae = tags.get("aeroway", "")
        mm = tags.get("man_made", "")
        pl = tags.get("place", "")
        if nat == "beach":
            return "beach"
        if mm == "pier":
            return "pier"
        if ae in ("apron", "aerodrome"):
            return "airport"
        if pl == "square" or (tags.get("highway") == "pedestrian" and tags.get("area") == "yes"):
            return "plaza"
        if ls in ("park", "garden") or lu == "recreation_ground":
            return "park"
        if nat == "wood" or lu == "forest":
            return "forest"
        if lu in ("grass", "meadow") or ls == "pitch":
            return "grass"
        if lu in ("commercial", "retail"):
            return "commercial"
        if lu == "residential":
            return "residential"
        return None

    def buffer_line_as_poly(pts: list[tuple[float, float]], half_w: float) -> list[tuple[float, float]]:
        if len(pts) < 2:
            return []
        left: list[tuple[float, float]] = []
        right: list[tuple[float, float]] = []
        for i in range(len(pts)):
            if i == 0:
                dx, dz = pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]
            elif i == len(pts) - 1:
                dx, dz = pts[-1][0] - pts[-2][0], pts[-1][1] - pts[-2][1]
            else:
                dx, dz = pts[i + 1][0] - pts[i - 1][0], pts[i + 1][1] - pts[i - 1][1]
            l = math.hypot(dx, dz) or 1.0
            nx, nz = -dz / l * half_w, dx / l * half_w
            left.append((pts[i][0] + nx, pts[i][1] + nz))
            right.append((pts[i][0] - nx, pts[i][1] - nz))
        return left + list(reversed(right))

    areas: list[dict[str, Any]] = []

    def add_area(aid: str, tags: dict[str, str], pts_world: list[tuple[float, float]]) -> None:
        kind = classify_landuse(tags)
        if not kind or len(pts_world) < 3:
            return
        area = abs(polygon_signed_area(pts_world))
        min_area = 20.0 if kind == "pier" else 100.0
        if kind == "residential" and area < 5000.0:
            return
        if area < min_area:
            return
        tol = 1.0 if kind == "pier" else 2.2
        simp = simplify_ring(pts_world, tol)
        if len(simp) < 3:
            return
        item: dict[str, Any] = {
            "id": aid,
            "kind": kind,
            "polygon": [[p[0], p[1]] for p in simp],
        }
        name = (tags.get("name") or "").strip()
        if name:
            item["name"] = name
        areas.append(item)

    for rel in rels:
        tags = rel.get("tags", {})
        outer_seqs: list[list[int]] = []
        for m in rel.get("members", []):
            if m.get("type") == "way" and m.get("role", "outer") in ("outer", ""):
                mw = ways.get(m["ref"])
                if mw and len(mw.get("nodes", [])) >= 2:
                    outer_seqs.append(mw["nodes"])
        for idx, ring in enumerate(stitch_undirected_rings(outer_seqs, nodes)):
            pts = nodes_to_world(ring[:-1], nodes)
            aid = f"rel/{rel['id']}" if idx == 0 else f"rel/{rel['id']}_{idx}"
            add_area(aid, tags, pts)

    for wid, w in ways.items():
        if wid in used_in_rel:
            continue
        tags = w.get("tags", {})
        nids = w.get("nodes", [])
        if len(nids) < 2:
            continue
        if nids[0] == nids[-1] and len(nids) >= 4:
            add_area(f"way/{wid}", tags, nodes_to_world(nids[:-1], nodes))
        elif tags.get("man_made") == "pier":
            # Open pier line -> thin rectangular polygon
            poly = buffer_line_as_poly(nodes_to_world(nids, nodes), 3.0)
            add_area(f"way/{wid}", tags, poly)

    kind_counts: dict[str, int] = defaultdict(int)
    for a in areas:
        kind_counts[a["kind"]] += 1
    print(f"  -> {len(areas)} landuse areas, counts={dict(kind_counts)}")
    return {"areas": areas}


# ---------------------------------------------------------------------------
# 6. Fetch POIs
# ---------------------------------------------------------------------------
def fetch_pois(client: OverpassClient) -> dict[str, Any]:
    print("\n=== Fetching POIs ===")
    bw = bbox_str(WIDE_BOUNDS)
    bc = bbox_str(CITY_BOUNDS)
    ql = f"""
[out:json][timeout:120];
(
  nwr["amenity"="place_of_worship"]["name"]({bw});
  nwr["tourism"~"^(museum|attraction|viewpoint|theme_park)$"]["name"]({bw});
  nwr["tourism"~"^(hotel|resort)$"]["name"]({bc});
  nwr["natural"="beach"]["name"]({bw});
  nwr["leisure"="park"]["name"]({bw});
  nwr["amenity"~"^(cafe|restaurant|marketplace)$"]["name"]({bc});
  way["bridge"]["name"]({bw});
);
out center tags;
"""
    raw = client.query("pois_danang", ql)

    def poi_kind(tags: dict[str, str]) -> str:
        if tags.get("bridge") and tags.get("bridge") != "no":
            return "bridge"
        if tags.get("natural") == "beach":
            return "beach"
        if tags.get("leisure") == "park":
            return "park"
        amenity = tags.get("amenity", "")
        if amenity == "place_of_worship":
            name_low = (tags.get("name") or "").lower()
            if "chùa" in name_low or "pagoda" in name_low or "temple" in name_low:
                return "pagoda"
            if "nhà thờ" in name_low or "church" in name_low or "cathedral" in name_low:
                return "church"
            return "temple"
        if amenity in ("cafe", "restaurant", "marketplace"):
            return amenity
        tourism = tags.get("tourism", "")
        if tourism:
            return tourism
        return "landmark"

    priority = {
        "bridge": 0,
        "beach": 1,
        "museum": 2,
        "attraction": 3,
        "viewpoint": 4,
        "theme_park": 5,
        "pagoda": 6,
        "church": 7,
        "temple": 8,
        "park": 9,
        "marketplace": 10,
        "hotel": 11,
        "resort": 12,
        "cafe": 13,
        "restaurant": 14,
        "landmark": 15,
    }

    parsed: list[tuple[int, dict[str, Any]]] = []
    for el in raw["elements"]:
        tags = el.get("tags", {})
        name = (tags.get("name") or "").strip()
        if not name:
            continue
        if "lat" in el and "lon" in el:
            lat, lon = el["lat"], el["lon"]
        elif "center" in el:
            lat, lon = el["center"]["lat"], el["center"]["lon"]
        else:
            continue
        kind = poi_kind(tags)
        if kind == "bridge" and "cầu" not in name.lower() and "bridge" not in name.lower():
            continue
        wx, wz = lat_lon_to_world(lat, lon)
        parsed.append(
            (
                priority.get(kind, 99),
                {
                    "id": f"{el['type']}/{el['id']}",
                    "name": name,
                    "kind": kind,
                    "x": r1(wx),
                    "z": r1(wz),
                    "lat": round(lat, 6),
                    "lon": round(lon, 6),
                },
            )
        )

    # Sort by priority and deduplicate same (kind, normalized name) within 200m
    parsed.sort(key=lambda item: (item[0], item[1]["name"]))
    pois: list[dict[str, Any]] = []
    seen_by_key: dict[tuple[str, str], list[tuple[float, float]]] = defaultdict(list)
    kind_caps = {"cafe": 120, "restaurant": 120, "hotel": 110}
    kind_counts: dict[str, int] = defaultdict(int)

    for _, p in parsed:
        k = p["kind"]
        cap = kind_caps.get(k)
        if cap is not None and kind_counts[k] >= cap:
            continue
        key = (k, p["name"].lower())
        dup = False
        for sx, sz in seen_by_key[key]:
            if math.hypot(p["x"] - sx, p["z"] - sz) < 250.0:
                dup = True
                break
        if dup:
            continue
        seen_by_key[key].append((p["x"], p["z"]))
        kind_counts[k] += 1
        pois.append(p)

    print(f"  -> {len(pois)} POIs, counts={dict(kind_counts)}")
    return {"pois": pois}


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------
def write_json(path: Path, data: Any) -> int:
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    path.write_text(text, encoding="utf-8")
    return path.stat().st_size


def main() -> int:
    parser = argparse.ArgumentParser(description="Fetch real Da Nang OSM & DEM data.")
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT_DIR)
    parser.add_argument("--cache-dir", type=Path, default=DEFAULT_CACHE_DIR)
    parser.add_argument("--refresh", action="store_true", help="Ignore cached Overpass/DEM tiles")
    parser.add_argument("--max-buildings", type=int, default=18000)
    args = parser.parse_args()

    t0 = time.time()
    args.out_dir.mkdir(parents=True, exist_ok=True)
    client = OverpassClient(args.cache_dir, refresh=args.refresh)

    water_data, water_polys_raw, coastlines_world = fetch_water(client)
    terrain_grid, terrain_meta = fetch_terrain(
        args.cache_dir, args.refresh, water_polys_raw, coastlines_world
    )
    roads_data = fetch_roads(client)
    buildings_data = fetch_buildings(client, max_buildings=args.max_buildings)
    landuse_data = fetch_landuse(client)
    pois_data = fetch_pois(client)

    print("\n=== Writing Output Files ===")
    terrain_bin_path = args.out_dir / "terrain.bin"
    terrain_bin_path.write_bytes(struct.pack(f"<{len(terrain_grid)}f", *terrain_grid))
    sizes = [
        ("terrain.bin", terrain_bin_path.stat().st_size),
        ("terrain.json", write_json(args.out_dir / "terrain.json", terrain_meta)),
        ("water.json", write_json(args.out_dir / "water.json", water_data)),
        ("roads.json", write_json(args.out_dir / "roads.json", roads_data)),
        ("buildings.json", write_json(args.out_dir / "buildings.json", buildings_data)),
        ("landuse.json", write_json(args.out_dir / "landuse.json", landuse_data)),
        ("pois.json", write_json(args.out_dir / "pois.json", pois_data)),
    ]
    total = sum(sz for _, sz in sizes)
    for fname, sz in sizes:
        print(f"  {fname:16s} {sz / 1024:9.1f} KB")
    print(f"  {'TOTAL':16s} {total / (1024 * 1024):9.2f} MB in {time.time() - t0:.1f}s")
    return 0


if __name__ == "__main__":
    sys.exit(main())
