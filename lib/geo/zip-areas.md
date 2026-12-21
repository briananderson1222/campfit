# Supported ZIP areas

Each ZIP point is the internal-point latitude and longitude from the [2024 Census ZCTA Gazetteer](https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2024_Gazetteer/2024_Gaz_zcta_national.zip), rounded to five decimal places. A rebuild with this method reproduces every file below.

| File | Community | Selection | ZIPs |
| --- | --- | --- | --- |
| [colorado-zips.json](./colorado-zips.json) | `colorado` | Every Colorado ZCTA (80–81) | 527 |
| [albuquerque-zips.json](./albuquerque-zips.json) | `albuquerque` | NM ZCTAs (870–884) within 30 mi of the 87102 point (downtown) | 35 |
| [austin-zips.json](./austin-zips.json) | `austin` | TX ZCTAs (750–799) within 30 mi of the 78701 point (downtown) | 73 |

Radii are straight-line distances between internal points.

- **Albuquerque:** reaches Rio Rancho, Bernalillo, Placitas, the East Mountains, Edgewood and Los Lunas. It leaves out Belen (87002, 32.5 mi) and Santa Fe.
- **Austin:** reaches Georgetown, Taylor, Bastrop, Lockhart, Kyle, Buda, Wimberley and Dripping Springs. It leaves out San Marcos (78666, 30.5 mi).

`zipPoint` returns nothing for other ZIPs or PO Box-only codes such as 87103, and `zipCommunity` maps a supported ZIP to its community.

A venue gets a ZIP estimate only when three things agree:
- its listed state (CO, Colorado, NM, N.M., New Mexico, TX, Tex. or Texas)
- any state written before the ZIP in the address
- the table the ZIP comes from

The street-address table is Colorado-only. Listing coordinates take precedence.
