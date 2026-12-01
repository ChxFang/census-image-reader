"""Rebuild the reader's New York 1950 image index from NARA's public JSON.

    python scripts/build_1950_index.py
    python scripts/build_1950_index.py --source ny.json --output-json index-1950.json

The default destination is data/1950/ny.json. Use --html to update a copy of
the older reader with an embedded index. No schedule images are downloaded.
"""

import argparse
import json
import os
import re
import tempfile
from pathlib import Path
from urllib.request import urlopen


PROJECT = Path(__file__).resolve().parents[1]

# Each key identifies an exact record in NARA's bulk index (county, ED, folder,
# first image, count, roll). Values follow the ED numbers on the scans. In
# folder 105386 the Brooklyn 24-2274 portfolio cover starts at image 0035.
# Folder 231825 identifies the other affected portfolio as Orleans 37-3B.
# Keep the physical filenames, image sequence and roll attached to each scan.
# Nassau folder 218005 is marked 30-612 on the scan. The revised 1950
# description on page 164A identifies 30-612B; its companion 30-612A has its
# own source folder. See 1950census-descriptions/New_York/New_York-0030/
# New_York-0030_0183.jpg in NARA's bucket.
KINGS = "kings-county"
CORRECTIONS = {
    (KINGS, "24-2270", 105382, 1, 7, 2766): [(KINGS, "24-2270A", 1, 7)],
    (KINGS, "24-2271", 105383, 1, 7, 2766): [(KINGS, "24-2270B", 1, 7)],
    (KINGS, "24-2272", 105384, 1, 39, 2766): [(KINGS, "24-2271", 1, 39)],
    (KINGS, "24-2273", 105385, 1, 35, 2766): [(KINGS, "24-2272", 1, 35)],
    (KINGS, "24-2274", 105386, 1, 70, 2766): [
        (KINGS, "24-2273", 1, 34), (KINGS, "24-2274", 35, 36)
    ],
    ("chemung-county", "8-3B", 231825, 1, 25, 4187): [("orleans-county", "37-3B", 1, 25)],
    ("nassau-county", "30-612", 218005, 1, 51, 6062): [("nassau-county", "30-612B", 1, 51)],
}


def check(condition, message):
    if not condition:
        raise ValueError(message)


def read_range(schedule, reservation, state):
    folder = schedule["folder"]
    files = schedule["files"]
    source, identifier, folder_digits, frame_digits = (
        ("1950-IndianCensus", "572858", 3, 3) if reservation else ("1950census", "43290879", 6, 4)
    )
    name_prefix = identifier + "-" + state.replace(" ", "_")
    prefix = f"{source}/{name_prefix}/{name_prefix}-"
    match = re.fullmatch(re.escape(prefix) + rf"([0-9]{{{folder_digits}}})", folder)
    check(match and files, f"Unexpected folder or empty image list: {folder}")
    first_file = files[0]
    name = folder.rsplit("/", 1)[-1]
    first_match = re.fullmatch(re.escape(name) + rf"-([0-9]{{{frame_digits}}})\.jpg", first_file)
    check(first_match, f"Unexpected first filename in {folder}: {first_file}")
    first = int(first_match[1])
    for frame, actual in enumerate(files, first):
        expected = f"{name}-{frame:0{frame_digits}d}.jpg"
        check(actual == expected, f"Cannot encode source order in {folder}: expected {expected}, got {actual}")
    return int(match[1]), first, len(files)


def build(source, state="New York", abbreviation="NY", corrections=CORRECTIONS, additions=()):
    check((source["state"], source["abbreviation"]) == (state, abbreviation), f"Expected {state} metadata")
    counties, reservation, cities = {}, {}, {}
    seen_folders, seen_eds, seen_corrections = set(), set(), set()
    image_count = p8_count = 0
    groups = source["county/city"]

    for group in groups:
        place = group["name"].split(", ")
        check(len(place) <= 2, f"Unexpected city/county label: {place}")
        county = place[-1].lower().replace(" ", "-") + "-county"
        counties.setdefault(county, {})
        for record in group["enumeration"]:
            ed, name = record["ed"], record["reservation"]
            if len(place) == 2:
                ed_prefix = ed.split("-")[0]
                check(cities.setdefault(ed_prefix, place[0]) == place[0], f"Ambiguous city for {ed_prefix}")
            roll = record["roll"]
            roll = int(roll) if roll.isdigit() else roll
            schedule = record["schedule_image"]
            folder, first, count = read_range(schedule, name, state)
            check(schedule["folder"] not in seen_folders, f"Duplicate source folder: {schedule['folder']}")
            seen_folders.add(schedule["folder"])
            if name:
                check(ed not in reservation, f"Duplicate reservation schedule for {ed}")
                reservation[ed] = dict(county=county, folder=folder, first=first, count=count, name=name, roll=roll)
                p8_count += count
                continue

            key = (county, ed, folder, first, count, roll)
            assignments = corrections.get(key)
            if assignments is None:
                assignments = [(county, ed, first, count)]
            else:
                seen_corrections.add(key)
            # A split must use every source image exactly once and in order.
            cursor = first
            for dest_county, dest_ed, start, length in assignments:
                check(start == cursor and length > 0, f"Overlapping or missing frames in {folder}")
                check(dest_ed not in seen_eds, f"Duplicate ED assignment: {dest_ed}")
                counties.setdefault(dest_county, {})[dest_ed] = [folder, start, length, roll]
                seen_eds.add(dest_ed)
                cursor += length
            check(cursor == first + count, f"Incomplete frame coverage in {folder}")
            image_count += count

    changed = corrections.keys() - seen_corrections
    check(not changed, f"NARA's source changed. Recheck the original scans for: {sorted(changed)}")
    for county, ed, folder, first, count, roll in additions:
        prefix = "43290879-" + state.replace(" ", "_")
        folder_name = f"1950census/{prefix}/{prefix}-{folder:06d}"
        check(county in counties and first >= 0 and count > 0, f"Invalid supplemental schedule: {ed}")
        check(folder_name not in seen_folders and ed not in seen_eds,
              f"Supplemental schedule {ed} now overlaps the source. Recheck its frames.")
        counties[county][ed] = [folder, first, count, roll]
        seen_folders.add(folder_name)
        seen_eds.add(ed)
        image_count += count
    for ed, item in reservation.items():
        check(ed in counties[item["county"]], f"Missing general schedule for reservation ED {ed}")
    counts = dict(counties=len(counties), eds=len(seen_eds), images=image_count,
                  reservationImages=p8_count, sourceGroups=len(groups))
    return dict(counties=counties, reservation=reservation, cities=cities, counts=counts)


def replace_file(path, content):
    handle = tempfile.NamedTemporaryFile(dir=path.parent, delete=False)
    temporary = Path(handle.name)
    try:
        with handle:
            handle.write(content)
        if path.exists():
            temporary.chmod(path.stat().st_mode)
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def write_html(path, encoded, element="data-1950"):
    original = path.read_bytes()
    pattern = re.compile(rb'(<script\b(?=[^>]*\bid="' + re.escape(element.encode("ascii")) +
                         rb'")(?=[^>]*\btype="application/json")[^>]*>).*?(</script\s*>)', re.DOTALL)
    result, matches = pattern.subn(lambda m: m[1] + encoded + m[2], original)
    check(matches == 1, f"Expected exactly one {element} script in {path}, found {matches}")
    if result != original:
        replace_file(path, result)


def main(state="New York", abbreviation="NY", element="data-1950", corrections=CORRECTIONS, additions=()):
    filename = abbreviation.lower() + ".json"
    parser = argparse.ArgumentParser(description=f"Rebuild the reader's 1950 {state} index from NARA's metadata.")
    parser.add_argument("--source", type=Path, help=f"local copy of NARA's metadata/json/{filename}")
    output = parser.add_mutually_exclusive_group()
    output.add_argument("--html", type=Path, help="update an older HTML reader's embedded index")
    output.add_argument("--output-json", type=Path, help=f"alternate JSON file (default: data/1950/{filename})")
    args = parser.parse_args()
    if args.source:
        with args.source.open("rb") as stream:
            source = json.load(stream)
    else:
        url = "https://nara-1950-census.s3.us-east-2.amazonaws.com/metadata/json/" + filename
        with urlopen(url, timeout=120) as stream:
            source = json.load(stream)
    index = build(source, state, abbreviation, corrections, additions)
    encoded = json.dumps(index, separators=(",", ":"), ensure_ascii=True).replace("<", r"\u003c").encode("ascii")
    if args.html:
        write_html(args.html, encoded, element)
    else:
        target = args.output_json or PROJECT / "data" / "1950" / filename
        target.parent.mkdir(parents=True, exist_ok=True)
        replace_file(target, encoded)
    print(json.dumps(index["counts"]))


if __name__ == "__main__":
    main()
