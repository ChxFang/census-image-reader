# Census Records

Browse original 1940 and 1950 New York population schedules by census year, county, enumeration district (ED), and image. The reader covers all 62 counties in both years. Choose a year before searching an ED number. A yearless link to a 1940 scan still opens the same page.

[Open the reader](https://chxfang.github.io/census-image-reader/) · [Brooklyn, 1940, ED 24-2013A, image 3](https://chxfang.github.io/census-image-reader/#year=1940&county=kings-county&ed=24-2013A&page=3) · [Port Chester, 1950, ED 60-329, image 2](https://chxfang.github.io/census-image-reader/#year=1950&county=westchester-county&ed=60-329&page=2)

## Reading and sharing a scan

Scroll over the image to zoom and drag to move it. The browser address links to the current image in this reader. **Copy NARA page link** copies the source link for that image. For 1950, the original JPEG opens directly and **View ED at NARA** opens the district's official search results. Image numbers include all scanned pages. For Port Chester ED 60-329, image 1 is the portfolio cover and image 2 is handwritten sheet 1.

**Save this reader to your computer** downloads an HTML file with both years' indexes. An internet connection is needed to load the scans from the U.S. National Archives and Records Administration (NARA).

## Coverage and sources

| Year | EDs | Scans |
| --- | ---: | ---: |
| 1940 | 16,208 | 382,992 |
| 1950 | 20,306 | 606,100 |

The 1950 count includes 606,049 regular population scans and 51 supplementary Shinnecock Indian Reservation Schedule (P8) scans. In Suffolk County ED 52-290, use **Schedule type** to switch between the 9 regular scans and the 51 P8 scans. Cities filed separately by NARA, including Yonkers and Buffalo, appear under their counties in this reader.

The 1950 index follows NARA's original image files. A small number of ED labels were checked against portfolio covers, population forms, and contemporary district descriptions. Notes beside the affected scans explain the differences and link to the original descriptions. These cases include Kings County EDs 24-2270A through 24-2274, Orleans County ED 37-3B, and Nassau County ED 30-612B. The Nassau forms read 30-612, which also works in the search box.

[NARA 1940 dataset](https://www.archives.gov/developer/1940-census) · [NARA 1950 dataset](https://www.archives.gov/developer/1950-census) · [NARA's New York 1950 metadata](https://nara-1950-census.s3.us-east-2.amazonaws.com/metadata/json/ny.json)

## Updating the 1950 index

Run `python scripts/build_1950_index.py` from the repository with Python 3.9 or newer. To use an existing copy of NARA's statewide metadata, run `python scripts/build_1950_index.py --source ny.json`. The script validates the image sequences and the records used for the documented corrections before updating the embedded index.

The website code is licensed under the [MIT License](LICENSE). NARA provides the original census scans.
