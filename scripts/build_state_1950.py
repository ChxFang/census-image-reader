"""Build a Census Records state index from NARA's ordered 1950 image metadata.

    python scripts/build_state_1950.py AL
    python scripts/build_state_1950.py VA --source va.json --config reviewed.json

The existing state index supplies its reviewed geographic and source corrections
unless --config is provided. Only the selected state's JSON file is replaced.
"""

import argparse
import hashlib
import json
import re
from collections import defaultdict
from pathlib import Path
from urllib.request import urlopen

from build_1950_index import replace_file


PROJECT = Path(__file__).resolve().parents[1]
BASE = "https://nara-1950-census.s3.us-east-2.amazonaws.com/"


def check(condition, message):
    if not condition:
        raise ValueError(message)


def county_slug(name):
    return name.lower().replace(" ", "-") + "-county"


def location_for(group, ed, config):
    names = group.split(", ")
    check(len(names) <= 2, f"Unrecognized city/county format: {group}")
    county = names[-1]
    fallback = [county_slug(county), county + " County"]
    if len(names) == 2:
        fallback.append(names[0])
    loc = config.get("groups", {}).get(group, fallback)
    loc = config.get("groupsByPrefix", {}).get(group, {}).get(ed.split("-")[0], loc)
    check(isinstance(loc, list) and len(loc) in (2, 3), f"Invalid county assignment for {group}")
    return loc[0], loc[1], loc[2] if len(loc) == 3 else None


def roll_value(value):
    text = str(value).strip() if value is not None else ""
    return int(text) if text.isdigit() else None if text in ("", "N/A") else text


def pack_folder(state, path, files, roll, p8):
    """Use the compact range only when its expanded names exactly match the source."""
    check(files and len(files) == len(set(files)), f"Empty or repeated image list in {path}")
    collection, uid, digits, frames = (
        ("1950-IndianCensus", "572858", 3, 3) if p8 else ("1950census", "43290879", 6, 4)
    )
    name = uid + "-" + state.replace(" ", "_")
    expected_dir = f"{collection}/{name}/{name}-"
    check(isinstance(path, str) and not path.startswith("/") and ".." not in path.split("/"), f"Invalid source path: {path}")
    for file in files:
        check(isinstance(file, str) and "/" not in file and file.lower().endswith(".jpg"), f"Invalid filename in {path}")
    match = re.fullmatch(re.escape(expected_dir) + rf"(\d{{{digits}}})", path)
    basename = path.rsplit("/", 1)[-1]
    frame = re.fullmatch(re.escape(basename) + rf"-(\d{{{frames}}})\.jpg", files[0])
    first = int(frame[1]) if frame else 0
    folder = int(match[1]) if match else 0
    result = [folder, first, len(files), roll]
    if not match or not frame or any(f != f"{basename}-{first+i:0{frames}d}.jpg" for i,f in enumerate(files)):
        result.append(files)
        if not match:
            result.append(path)
    return result


def build(raw, abbr, config):
    data = json.loads(raw)
    check(data["abbreviation"] == abbr, f"Expected {abbr} metadata")
    state = data["state"]
    source_url = BASE + "metadata/json/" + abbr.lower() + ".json"
    manifest = dict(abbr=abbr, name=state, counties={}, countyLabels={}, cities={}, reservation={})
    labels = manifest["countyLabels"]
    notes = dict(config.get("notes", {}))
    standard = defaultdict(list)
    supplements = defaultdict(list)
    seen_paths, seen_adjustments = set(), set()
    cities = defaultdict(dict)
    group_names = set()

    def put(county, ed, city, path, packed, reservation, note):
        check(isinstance(ed, str) and ed and ed == ed.strip(), f"Invalid ED label for {path}")
        cities[ed.split("-")[0]][(county, ed)] = city
        if note:
            check(ed not in notes or notes[ed] == note, f"Conflicting ED notes for {ed}")
            notes[ed] = note
        key = (county, ed)
        if reservation:
            folder, first, count, roll, *extra = packed
            entry = dict(county=county, folder=folder, first=first, count=count, roll=roll, name=reservation)
            if extra:
                entry["files"] = extra[0]
                if len(extra) == 2:
                    entry["path"] = extra[1]
            supplements[key].append(entry)
        else:
            standard[key].append((path, packed))

    for group in data["county/city"]:
        group_name = group["name"]
        group_names.add(group_name)
        for record in group["enumeration"]:
            ed = record["ed"].strip()
            county, label, city = location_for(group_name, ed, config)
            check(labels.setdefault(county, label) == label, f"Inconsistent label for {county}")
            schedule = record["schedule_image"]
            path, files = schedule["folder"], schedule["files"]
            check(path not in seen_paths, f"Repeated source folder {path}")
            seen_paths.add(path)
            reservation = record.get("reservation") or ""
            roll = roll_value(record.get("roll"))
            packed = pack_folder(state, path, files, roll, reservation)
            parts = config.get("records", {}).get(path)
            if parts is None:
                put(county, ed, city, path, packed, reservation, None)
                continue
            seen_adjustments.add(path)
            cursor = packed[1]
            for part in parts:
                first, count = part.get("first", cursor), part.get("count", len(files))
                check(first == cursor and count > 0, f"Unexpected frame range in {path}")
                selected = files[first-packed[1]:first-packed[1]+count]
                check(len(selected) == count, f"Incomplete image range in {path}")
                new_county = part.get("county", county)
                if new_county != county and "label" in part:
                    check(labels.setdefault(new_county, part["label"]) == part["label"], f"County label conflict: {new_county}")
                put(new_county, part.get("ed", ed), part.get("city", city), path,
                    pack_folder(state, path, selected, roll, reservation), reservation, part.get("note"))
                cursor += count
            check(cursor == packed[1] + len(files), f"Unassigned scans in {path}")

    check(seen_adjustments == config.get("records", {}).keys(), "One or more reviewed source folders have changed")
    unknown_groups = (set(config.get("groups", {})) | set(config.get("groupsByPrefix", {}))) - group_names
    check(not unknown_groups, f"Reviewed source groups no longer present: {sorted(unknown_groups)}")
    for row in config.get("additions", []):
        county, ed = row["county"], row["ed"]
        reservation = row.get("reservation") or ""
        p8 = bool(reservation)
        name = ("572858-" if p8 else "43290879-") + state.replace(" ", "_")
        basename = f"{name}-{row['folder']:0{3 if p8 else 6}d}"
        path = row.get("path") or f"{'1950-IndianCensus' if p8 else '1950census'}/{name}/{basename}"
        check(path not in seen_paths and county in labels, f"Invalid or overlapping supplemental folder: {path}")
        seen_paths.add(path)
        files = row.get("files") or [f"{basename}-{i:0{3 if p8 else 4}d}.jpg"
                                    for i in range(row["first"], row["first"] + row["count"])]
        put(county, ed, row.get("city"), path, pack_folder(state,path,files,roll_value(row.get("roll")),p8),
            reservation, row.get("note"))

    seen_portfolios = set()
    image_count = p8_count = 0
    for county, ed in sorted(standard.keys() | supplements.keys()):
        check(county in labels, f"No display label for corrected county {county}")
        portfolios = standard.get((county, ed), [])
        regular = None
        if portfolios:
            if len(portfolios) == 1:
                regular = portfolios[0][1]
            else:
                key = county + "/" + ed
                order = config.get("portfolios", {}).get(key, [])
                indexed = dict(portfolios)
                check(len(order) == len(portfolios) and set(order) == indexed.keys(), f"Review source portfolio order for {key}")
                regular = {"runs": [indexed[path] for path in order]}
                seen_portfolios.add(key)
            image_count += sum(packed[2] for _, packed in portfolios)
        manifest["counties"].setdefault(county, {})[ed] = regular
        extra = supplements.get((county, ed), [])
        if extra:
            check(len(extra) == 1 and ed not in manifest["reservation"], f"Review multiple reservation series for {county}/{ed}")
            manifest["reservation"][ed] = extra[0]
            p8_count += extra[0]["count"]
    check(seen_portfolios == config.get("portfolios", {}).keys(), "Reviewed multi-folder portfolio changed")
    manifest["countyLabels"] = {key: labels[key] for key in manifest["counties"]}
    for prefix, locations in cities.items():
        distinct = set(locations.values())
        if len(distinct) == 1:
            city = next(iter(distinct))
            if city:
                manifest["cities"][prefix] = city
        else:
            for (county, ed), city in locations.items():
                if city:
                    manifest.setdefault("cityByED", {}).setdefault(county, {})[ed] = city
    counties = manifest["counties"]
    manifest["counts"] = dict(counties=len(counties), eds=sum(map(len, counties.values())),
                              images=image_count, reservationImages=p8_count, sourceGroups=len(group_names))
    if notes:
        manifest["notes"] = notes
    for key in ("aliases", "evidence"):
        if key in config:
            manifest[key] = config[key]
    manifest["source"] = dict(url=source_url, sha256=hashlib.sha256(raw).hexdigest())
    if config:
        manifest["adjustments"] = config
    return manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("state", help="two-letter postal abbreviation, e.g. MD")
    parser.add_argument("--source", type=Path, help="local NARA metadata JSON in place of the online copy")
    parser.add_argument("--config", type=Path, help="reviewed source corrections and geographic group mappings")
    parser.add_argument("--output-json", type=Path, help="alternate output file (default: data/1950/<state>.json)")
    args = parser.parse_args()
    abbr = args.state.upper()
    check(re.fullmatch(r"[A-Z]{2}", abbr), "A two-letter state code is required")
    check(abbr not in {"NY", "PA"}, "Use build_1950_index.py for NY or build_1950_pa_index.py for PA to retain their historical ED corrections.")
    target = PROJECT / "data" / "1950" / (abbr.lower() + ".json")
    config = {}
    source_hash = None
    if args.config:
        config = json.loads(args.config.read_bytes())
    elif target.exists():
        old = json.loads(target.read_bytes())
        check(old["abbr"] == abbr, f"State code mismatch in {target}")
        config = old.get("adjustments", {})
        source_hash = old["source"]["sha256"]
    if args.source:
        raw = args.source.read_bytes()
    else:
        with urlopen(BASE + "metadata/json/" + abbr.lower() + ".json", timeout=120) as response:
            raw = response.read()
    if source_hash and config and hashlib.sha256(raw).hexdigest() != source_hash:
        raise ValueError("NARA metadata changed. Review the saved adjustments and pass the reviewed JSON with --config.")
    result = build(raw, abbr, config)
    content = json.dumps(result, separators=(",", ":"), ensure_ascii=True).replace("<", r"\u003c")
    target = args.output_json or target
    target.parent.mkdir(parents=True, exist_ok=True)
    replace_file(target, content.encode("ascii"))
    print(abbr, json.dumps(result["counts"]))


if __name__ == "__main__":
    main()
