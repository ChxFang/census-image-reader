"""Rebuild the Pennsylvania 1950 schedule index embedded in index.html.

    python scripts/build_1950_pa_index.py
    python scripts/build_1950_pa_index.py --source pa.json --output-json pa1950.json
"""

from build_1950_index import main


# NARA's live search uses these revised ED numbers. The contemporary written
# descriptions and the P1 schedules identify the corresponding portfolios.
# Original description scans are available at:
# https://nara-1950-census.s3.us-east-2.amazonaws.com/1950census-descriptions/Pennsylvania/
PHILADELPHIA = "philadelphia-county"
ALLEGHENY = "allegheny-county"
LACKAWANNA = "lackawanna-county"
CORRECTIONS = {
    # Pennsylvania-0051/Pennsylvania-0051_0197.jpg (printed p. 188A).
    # Both first P1 sheets give the corrected ED. 51-773B is Pelham Park Apartments.
    (PHILADELPHIA, "51-773", 67797, 1, 15, 1744): [(PHILADELPHIA, "51-773A", 1, 15)],
    (PHILADELPHIA, "51-713B", 232980, 1, 12, 1744): [(PHILADELPHIA, "51-773B", 1, 12)],
    # Pennsylvania-0051/Pennsylvania-0051_0756.jpg (p. 707A). The unsuffixed
    # schedule on Cottage Lane is 51-2807A. 51-2807B covers Ogontz Manor Apartments.
    (PHILADELPHIA, "51-2807", 111939, 1, 22, 2923): [(PHILADELPHIA, "51-2807A", 1, 22)],
    # Pennsylvania-0078/Pennsylvania-0078_0147.jpg (p. 121A), Leach Farm.
    (ALLEGHENY, "77-257B", 233023, 0, 21, 2297): [(ALLEGHENY, "77-357B", 0, 21)],
    # Pennsylvania-0078/Pennsylvania-0078_0190.jpg (p. 163A). Pennsylvania
    # College for Women is a separate ED, 77-480B, in its own image folder.
    (ALLEGHENY, "77-480", 191373, 1, 51, 5287): [(ALLEGHENY, "77-480A", 1, 51)],
    # Pennsylvania-0080/Pennsylvania-0080_0064.jpg (p. 59A).
    (LACKAWANNA, "79-165B", 232654, 1, 14, 2935): [(LACKAWANNA, "79-164B", 1, 14)],
}

# https://1950census.archives.gov/api/manifest?state=PA&ed=77-480B
# 77-480B is present in the live census search and the public image bucket,
# but absent from metadata/json/pa.json. Use its 14 actual image keys;
# the bulk file supplies no roll number for the omitted folder.
ADDITIONS = [(ALLEGHENY, "77-480B", 234607, 1, 14, None)]

# The bucket also contains 139392-0021.jpg for 51-707. It is byte-identical
# to 139392-0020.jpg, and NARA lists 20 images. Keep that published sequence.

if __name__ == "__main__":
    main("Pennsylvania", "PA", "data-1950-pa", CORRECTIONS, ADDITIONS)
