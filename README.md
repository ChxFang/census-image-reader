# Census Records

Browse original 1950 population schedules from 19 states and 1940 population schedules from New York. Choose a state and year before searching an enumeration district (ED) number. A link saved before the state selector was introduced still opens its original New York scan.

[Open the reader](https://chxfang.github.io/census-image-reader/) · [Brooklyn, 1940, ED 24-2013A, image 3](https://chxfang.github.io/census-image-reader/#year=1940&county=kings-county&ed=24-2013A&page=3) · [Port Chester, 1950, ED 60-329, image 2](https://chxfang.github.io/census-image-reader/#year=1950&county=westchester-county&ed=60-329&page=2)

[Philadelphia, 1950, ED 51-1, sheet 1](https://chxfang.github.io/census-image-reader/#year=1950&state=PA&county=philadelphia-county&ed=51-1&page=2) · [Pittsburgh, 1950, ED 77-1, sheet 1](https://chxfang.github.io/census-image-reader/#year=1950&state=PA&county=allegheny-county&ed=77-1&page=2)

## Reading and sharing a scan

Select **Investigate a boundary** beside the schedule selectors. **Original records** displays the ED description microfilm, population schedules and historical map.

On wide screens, drag the vertical divider to give **Original records** more room, or select **Expand** to view it alone. **Restore layout** brings back the other panels. Drag the horizontal handles below the scan, **Schedule addresses** or the map to adjust their heights. Double-click a handle to reset it. You can also focus a handle with Tab, resize with the arrow keys and reset with Home.

1. In **Schedule addresses**, choose an OpenAI model and read one page or all pages. Each extracted street and house number links to its census page and line. When the writing can be located on the scan, selecting the address highlights it. Saved readings are tracked by model.
2. In **Address map**, select an address to open its source page. For two EDs that divide one verified block, the map can show a candidate split based on cited house numbers, modern tax lots and building footprints. The two polygons cover the parent block and use the same interior boundary. Where the evidence only locates addresses, the map identifies those locations for review.
3. Select **Save polygons** below the map to download the displayed candidates, source references and review notes as a GeoJSON file. The filename includes the state, county, ED identifiers and census year.

Both steps use the project's fixed analysis service. Personal keys can be remembered on a trusted browser or removed with **Forget saved key**. With project access, enter the team's separate access code. Browsing original records and previously checked evidence uses no API credits.

The [Brooklyn 24-2013A/B example](https://chxfang.github.io/census-image-reader/investigate/?year=1940&state=NY&county=kings-county&ed=24-2013A&compare=24-2013B) includes an additional lot diagram showing its proposed internal division. Select **1417 Prospect Place** to inspect A, image 3, sheet 2A, line 25.

The [Brooklyn 24-2027A/B investigation](https://chxfang.github.io/census-image-reader/investigate/?year=1940&state=NY&county=kings-county&ed=24-2027A&compare=24-2027B) covers Block F between Prospect Place, Howard Avenue, Park Place and Ralph Avenue. The written ED descriptions assign Prospect Place to A and Park Place to B. The first schedule for A records 1727 Park Place, and the first for B records 1646 Prospect Place. The map uses the ED recorded on each schedule for those addresses. The historic map identifies the parent block. Its proposed interior division uses modern buildings and lots and requires historical review.

The [Manhattan 31-645B/A investigation](https://chxfang.github.io/census-image-reader/investigate/?year=1940&state=NY&county=new-york-county&ed=31-645B&compare=31-645A) opens at Block D between First and Second Avenues and East 10th and East 11th Streets. Description frame 168 assigns the Second Avenue and East 11th Street frontages to A, including a separate listing for the apartments at 170 Second Avenue. It assigns the First Avenue and East 10th Street frontages to B. Open B, schedule image 1, sheet 1A, line 1 to see 201 East 10th Street. Frame 167 and the historical map show the parent block. The precise line between the two districts inside the block remains unresolved. The checked address entries and their original pages are available without an API key.

For another investigation, select the neighboring ED when comparing a shared boundary. Read each district's **Original ED Description** and check the schedule addresses against their page and line. The AI suggestion can use the linked description images, page readings and any modern address matches already available in the investigation. Open its citations to check the ED letter, a quoted street, or a disputed house number. A quoted corner or frontage can help assign a building even when the sources leave the rest of the boundary open.

Scroll over the image to zoom and drag to move it. The browser address links to the current image in this reader. **Copy NARA page link** copies the source link for that image. For 1950, the original JPEG opens directly and **View ED at NARA** opens the district's official search results. Image numbers include all scanned pages. For Port Chester ED 60-329, image 1 is the portfolio cover and image 2 is handwritten sheet 1.

**Save this reader to your computer** downloads a single HTML file containing the available state indexes. It remembers the selected state and year in the filename. The indexes work locally. The scans load over the internet from the U.S. National Archives and Records Administration (NARA).

## Coverage and sources

| Collection | Counties and county equivalents | EDs | Scan positions |
| --- | ---: | ---: | ---: |
| 1940 · New York | 62 | 16,208 | 382,992 |
| 1950 · 19-state release | 947 | 91,621 | 2,605,645 |

The 1950 release includes Alabama, Connecticut, Delaware, Florida, Georgia, Maine, Maryland, Massachusetts, Mississippi, New Hampshire, New Jersey, New York, North Carolina, Pennsylvania, Rhode Island, South Carolina, Vermont, Virginia, and West Virginia. The county-equivalent count includes Baltimore City and Virginia's 27 independent cities as of 1950. [Coverage, Git commits, and rollback instructions by state](docs/1950-state-versions.md)

The New York 1950 count includes 606,049 regular population scans and 51 supplementary Shinnecock Indian Reservation Schedule (P8) scans. In Suffolk County ED 52-290, use **Schedule type** to switch between the 9 regular scans and the 51 P8 scans. Cities filed separately by NARA appear under their counties. In Pennsylvania, Pittsburgh is under Allegheny County. Bethlehem EDs appear under either Lehigh or Northampton County, according to their location.

The 1950 indexes follow NARA's original image files. A small number of ED labels were checked against portfolio covers, population forms, and contemporary district descriptions. Notes beside the affected scans explain the differences. New York cases include Kings County EDs 24-2270A through 24-2274, Orleans County ED 37-3B, and Nassau County ED 30-612B. The Nassau forms read 30-612, which also works in the search box.

In Pennsylvania, the reader includes Pittsburgh ED 77-480B. Its 14 scans appear in NARA's live directory and image collection. The statewide bulk index omits this portfolio, and its microfilm roll number could not be verified. Revised descriptions also identify several ED suffixes in Philadelphia, Pittsburgh, and Scranton. Searching for an unsuffixed split ED such as 51-773 offers both A and B. The scan totals count each position in the published sequence, including covers, single-page “No Population” records, and repeated frames.

[NARA 1940 dataset](https://www.archives.gov/developer/1940-census) · [NARA 1950 dataset](https://www.archives.gov/developer/1950-census) · [New York 1950 metadata](https://nara-1950-census.s3.us-east-2.amazonaws.com/metadata/json/ny.json) · [Pennsylvania 1950 metadata](https://nara-1950-census.s3.us-east-2.amazonaws.com/metadata/json/pa.json)

## Updating the 1950 indexes

Each 1950 state has its own file under `data/1950/`. To update Maryland, for example, run `python scripts/build_state_1950.py MD` from the repository. New York and Pennsylvania retain their existing commands, `python scripts/build_1950_index.py` and `python scripts/build_1950_pa_index.py`. Use Python 3.9 or newer. Pass `--source path/to/state.json` to use a local copy of NARA's metadata. Review that state's changes and commit them separately. The reader discovers the state files at runtime. For a local preview, serve the repository with `python -m http.server` and open the localhost address in a browser.

The website code is licensed under the [MIT License](LICENSE). NARA provides the original census scans.
