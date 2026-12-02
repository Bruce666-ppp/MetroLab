# Shenzhen passenger connections

MetroLab represents two external directions on the northern edge of the Kowloon map. Lo Wu connects via a public transport feeder at Kowloon Tong. Lok Ma Chau connects via Lai Chi Kok and represents separate road and rail clearance facilities. These local feeder points are model locations. The actual control points and the Shenzhen street and rail network lie outside the map.

## Historical controls

| Date | Change | Source |
| --- | --- | --- |
| 1979 and July 1983 | Through passenger trains resume and Lo Wu gains electrified KCR service in 1983. | [KCRC history](https://www.kcrc.com/en/about-kcrc/history.html) |
| 29 December 1989 and 8 August 1991 | Huanggang and Lok Ma Chau open to cargo first. Passenger clearance starts in August 1991. | [Shenzhen gazetteer](https://pnr.sz.gov.cn/attachment/1/1442/1442495/10537363.pdf#page=86) |
| 20 March 1997 and 27 January 2003 | Lok Ma Chau shuttle bus begins and passenger clearance becomes round-the-clock in 2003. | [Shenzhen gazetteer](https://pnr.sz.gov.cn/attachment/1/1442/1442495/10537363.pdf#page=86) |
| 20 August 2003 | The Individual Visit Scheme expands to Shenzhen. | [Hong Kong economic report](https://www.hkeconomy.gov.hk/en/pdf/er_03q4_p.pdf#page=10) |
| 15 August 2007 at 16:00 | Lok Ma Chau Spur Line passenger clearance opens with its own timetable. | [Hong Kong government commissioning notice](https://www.info.gov.hk/gia/general/200708/13/P200708130162.htm), [MTR hours](https://www.mtr.com.hk/en/customer/services/to_from_lw_lmc.html) |
| 4 February 2020 | Normal passenger clearance is suspended at all three facilities in the model. | [Immigration Department 2021 annual report](https://www.immd.gov.hk/publications/a_report_2021/en/appendix9.html) |
| 8 January and 6 February 2023 | Spur Line reopens with quotas. Lo Wu and Lok Ma Chau Road reopen in February and quotas are lifted. | [January arrangements](https://www.info.gov.hk/gia/general/202301/05/P2023010500649.htm), [February arrangements](https://www.info.gov.hk/gia/general/202302/03/P2023020300649.htm) |
| 1 December 2024 | Multiple-entry arrangements resume for qualifying Shenzhen residents. | [Immigration Department 2024 annual report](https://www.immd.gov.hk/publications/a_report_2024/sc/chapter2.html) |
| 12 October 2026 at 06:30 | The redeveloped Huanggang Port replaces passenger clearance at the old road facility. | [Commissioning arrangements](https://www.info.gov.hk/gia/general/202610/10/P2026101000007.htm?fontSize=1), [Observed initial volumes](https://www.info.gov.hk/gia/general/202611/18/P2026111800264.htm) |

## Calibration

- In 2019 the published two-way counts were 78,234,223 at Lo Wu, 50,156,435 at the Spur Line and 24,801,949 road passengers at Lok Ma Chau. The road value excludes drivers. The corresponding 2024 values were 64,216,170, 55,052,912 and 12,057,437. [2019 annual report](https://www.immd.gov.hk/publications/a_report_2019/en/appendix7.html), [2024 annual report](https://www.immd.gov.hk/publications/a_report_2024/en/appendix7.html)
- Earlier anchors include the 1998 weekday Lo Wu volume of about 165,000 and the road average of 20,000 a day, the 2006 Lo Wu average of 254,000 and road average of 134,300, and the 2010 Spur Line volume of at least 28.8 million. The 1979, 1983, 1990, 1991 and initial 2007 levels are scenario estimates. [1998 Yearbook](https://www.yearbook.gov.hk/1998/ewww/14/1406/middle-middle.htm), [2006 Yearbook](https://www.yearbook.gov.hk/2006/PDF/en/E13.pdf#page=20), [Immigration Department 2010 briefing](https://www.immd.gov.hk/eng/press/press-releases/20110113.html)
- Shenzhen residents are interpolated separately from Hong Kong population using Shenzhen's census and the 2024 statistical bulletin. The 1979 value is estimated. Passenger crossings count trips in each direction. They leave Hong Kong's resident count unchanged. [Shenzhen census](https://www.sz.gov.cn/attachment/0/783/783620/8806513.pdf#page=20), [2024 bulletin](https://tjj.sz.gov.cn/zwgk/zfxxgkml/tjsj/tjgb/content/post_12190509.html)
- The simulation assigns 18% of corridor traffic to demand relevant to the playable urban area. Hourly capacity, inspection time, purpose mix, restricted volumes and unsourced historical levels are calibrated estimates. SARS reduces volumes and visiting propensity. Exceptional election and holiday clearance arrangements are outside the model.

## Passenger journeys and accounting

- Nine purpose groups choose destinations using historical jobs, residents, schools, shops and visitor activity. The strongest destinations for each group share its demand. Airport trips move from Kai Tak to the external airport feeder on the date of the airport relocation. A shifted departure curve represents aggregate return demand after each group's modeled visit duration.
- Each facility clears independent inbound and outbound queues every five minutes. Waits may divert an unserved group to another available facility. Groups waiting beyond 65 minutes count as unmet. Inbound local travel starts after clearance and outbound clearance follows the Hong Kong leg of the journey.
- A walking network connection to a local feeder provides access to the player's existing operated station. An added station in this catchment allocates part of its standard construction cost to feeder fitout. Reuse incurs no new fitout cost.
- Rail mode choice compares the actual timetable and in-game fare with feeder, bus, minibus, taxi and background railway costs. The same border demand and tariff calculations inform automatic fleet recommendations. Station queues, transfers and train capacity govern who ultimately travels. Border clearance and external travel generate no player fare revenue.
- West Kowloon high-speed rail remains a separate external flow from its 2018 opening. Its scenario control is about 13,000 daily trips, based on the 2024 passenger total and the same modeled share of the urban catchment. [2024 annual report](https://www.immd.gov.hk/publications/a_report_2024/en/appendix7.html)
