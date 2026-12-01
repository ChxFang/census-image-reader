# Census Records

Browse original population schedules for New York (1940 and 1950) and Pennsylvania (1950) by county, enumeration district (ED), and image. Choose a state and year before searching an ED number. Previous New York links still open the same scan, including 1940 links saved without a year.

[Open the reader](https://chxfang.github.io/census-image-reader/) · [Brooklyn, 1940, ED 24-2013A, image 3](https://chxfang.github.io/census-image-reader/#year=1940&county=kings-county&ed=24-2013A&page=3) · [Port Chester, 1950, ED 60-329, image 2](https://chxfang.github.io/census-image-reader/#year=1950&county=westchester-county&ed=60-329&page=2)

[Philadelphia, 1950, ED 51-1, sheet 1](https://chxfang.github.io/census-image-reader/#year=1950&state=PA&county=philadelphia-county&ed=51-1&page=2) · [Pittsburgh, 1950, ED 77-1, sheet 1](https://chxfang.github.io/census-image-reader/#year=1950&state=PA&county=allegheny-county&ed=77-1&page=2)

## Reading and sharing a scan

Scroll over the image to zoom and drag to move it. The browser address links to the current image in this reader. **Copy NARA page link** copies the source link for that image. For 1950, the original JPEG opens directly and **View ED at NARA** opens the district's official search results. Image numbers include all scanned pages. For Port Chester ED 60-329, image 1 is the portfolio cover and image 2 is handwritten sheet 1.

**Save this reader to your computer** downloads an HTML file with all three indexes. An internet connection is needed to load the scans from the U.S. National Archives and Records Administration (NARA).

## Coverage and sources

| State | Year | Counties | EDs | Scans |
| --- | ---: | ---: | ---: | ---: |
| New York | 1940 | 62 | 16,208 | 382,992 |
| New York | 1950 | 62 | 20,306 | 606,100 |
| Pennsylvania | 1950 | 67 | 15,076 | 412,350 |

The New York 1950 count includes 606,049 regular population scans and 51 supplementary Shinnecock Indian Reservation Schedule (P8) scans. In Suffolk County ED 52-290, use **Schedule type** to switch between the 9 regular scans and the 51 P8 scans. Cities filed separately by NARA appear under their counties. In Pennsylvania, Pittsburgh is under Allegheny County. Bethlehem EDs appear under either Lehigh or Northampton County, according to their location.

The 1950 indexes follow NARA's original image files. A small number of ED labels were checked against portfolio covers, population forms, and contemporary district descriptions. Notes beside the affected scans explain the differences. New York cases include Kings County EDs 24-2270A through 24-2274, Orleans County ED 37-3B, and Nassau County ED 30-612B. The Nassau forms read 30-612, which also works in the search box.

In Pennsylvania, the reader includes Pittsburgh ED 77-480B. Its 14 scans appear in NARA's live directory and image collection. The statewide bulk index omits this portfolio, and its microfilm roll number could not be verified. Revised descriptions also identify several ED suffixes in Philadelphia, Pittsburgh, and Scranton. Searching for an unsuffixed split ED such as 51-773 offers both A and B. The scan totals count each position in the published sequence, including covers, single-page “No Population” records, and repeated frames.

[NARA 1940 dataset](https://www.archives.gov/developer/1940-census) · [NARA 1950 dataset](https://www.archives.gov/developer/1950-census) · [New York 1950 metadata](https://nara-1950-census.s3.us-east-2.amazonaws.com/metadata/json/ny.json) · [Pennsylvania 1950 metadata](https://nara-1950-census.s3.us-east-2.amazonaws.com/metadata/json/pa.json)

## Updating the 1950 indexes

For New York, run `python scripts/build_1950_index.py`. For Pennsylvania, run `python scripts/build_1950_pa_index.py`. Both commands run from the repository with Python 3.9 or newer. Pass `--source ny.json` or `--source pa.json` to use a local copy of the respective statewide metadata. Each command validates the image sequences and source corrections before updating its embedded index.

The website code is licensed under the [MIT License](LICENSE). NARA provides the original census scans.
