import { borderDates, borderSources } from './borderHistory.ts'

// Census controls. Yau Tsim and Mong Kok are combined before the district merger.
// Source and comparability notes are in docs/HONG-KONG-HISTORY.md.
export const councils = ['Southern', 'Wan Chai', 'Central and Western', 'Eastern', 'Yau Tsim Mong', 'Kwun Tong',
  'Sham Shui Po', 'Kowloon City', 'Wong Tai Sin', 'Sha Tin', 'Tuen Mun', 'Tai Po', 'Sai Kung', 'Yuen Long'] as const

export const census = [
  [1981, 221354, 236149, 283916, 474237, 424638, 625552, 467994, 493325, 503865, 118331, 120657, 74356, 42531, 189441],
  [1986, 243474, 200403, 257131, 500451, 353437, 690739, 433958, 432894, 438417, 362033, 287539, 140504, 46074, 211540],
  [1991, 257101, 180309, 253383, 560200, 282060, 578502, 380615, 402934, 386572, 506368, 380683, 202117, 130418, 229724],
  [2011, 278655, 152608, 251519, 588094, 307878, 622152, 380855, 377351, 420183, 630273, 487546, 296853, 436627, 578529],
] as const

export const external2021 = [692806, 506879, 316470, 489037, 668080] as const
export const industryShare = [[1981, .413], [1986, .358], [1991, .282], [2021, .055]] as const
export const cpiB = [65, 73.9, 81.7, 89.8, 97.4, 100.8, 104, 109.5, 117.6, 129] as const
export const priceAnchors = [[1990, 57], [2000, 95.9], [2016, 125.9], [2017, 127.8], [2018, 130.9],
  [2019, 134.6], [2020, 135], [2021, 137.1], [2022, 139.7], [2023, 142.6], [2024, 145.1], [2025, 147.2]] as const

// Territory-wide mid-year estimates, in thousands. District histories have their own controls.
export const territorialPopulation = [
  4929.7, 5063.1, 5183.4, 5264.5, 5345.1, 5397.9, 5456.2, 5524.6, 5580.5, 5627.6,
  5686.2, 5704.5, 5752, 5800.5, 5901, 6035.4, 6156.1, 6435.5, 6489.3, 6543.7,
  6606.5, 6665, 6714.3, 6744.1, 6730.8, 6783.5, 6813.2, 6857.1, 6916.3, 6957.8,
  6972.8, 7024.2, 7071.6, 7150.1, 7178.9, 7229.5, 7291.3, 7336.6, 7393.2, 7452.6,
  7507.9, 7481, 7413.1, 7346.1, 7536.1, 7524.1, 7498.9, 7518.3,
].map((thousands, i) => [1979 + i, thousands * 1000] as const)
// Shares under 15 and 65+, aggregated from the same mid-year releases.
export const ageShares = [[1979, .2666, .0621], [1991, .2084, .0873], [2001, .1636, .1122],
  [2011, .1165, .1331], [2021, .109, .1958], [2025, .0953, .2376]] as const

const landWorks = 'https://www.cedd.gov.hk/eng/about-us/achievements/land/regional-development/'
const newTowns = 'https://www.cedd.gov.hk/filemanager/eng/content_954/Info_Sheet3.pdf'
const railChronology = 'https://stationrailvoyageinfo.mtr.com.hk/en/decoding-rail'
export const rollingStockDates = {
  m: { date: '1979-10-01', source: railChronology, zone: '272' },
  a: { date: '1998-06-22', source: 'https://www.mtr.com.hk/archive/corporate/en/investor/sec/2001_form20fb.pdf#page=22', zone: '251S' },
  k: { date: '2002-08-18', source: 'https://www.mtr.com.hk/archive/corporate/en/investor/sec/2002_form20f/d20f.htm', zone: '297' },
  c: { date: '2011-12-01', source: 'https://www.mtr.com.hk/archive/corporate/en/investor/2011frpt_e/E110.pdf#page=2', monthOnly: true },
  q: { date: '2022-11-27', source: 'https://www.mtr.com.hk/en/corporate/projects/projects_ops_improve_train.html', zone: '295' },
} as const

interface HistoricalEvent {
  id: string
  date: string
  source: string
  zone?: string
  yearOnly?: boolean
  monthOnly?: boolean
}

export const events: readonly HistoricalEvent[] = [
  { id: 'newTownFirst', date: '1973-01-01', yearOnly: true, source: newTowns, zone: '271' },
  { id: 'housingShaTin', date: '1976-01-01', yearOnly: true, source: 'https://www.districtcouncils.gov.hk/st/english/info/highlight_01.html', zone: '271' },
  { id: 'taiPo', date: '1976-01-01', yearOnly: true, source: newTowns, zone: '271' },
  { id: 'opening', ...rollingStockDates.m },
  { id: 'electrification', date: '1983-07-15', source: 'https://www.kcrc.com/en/about-kcrc/history.html', zone: '271' },
  { id: 'hospital', date: '1984-04-30', source: 'https://www3.ha.org.hk/ntec/clusterreport/Cluster_Report_2014_15.pdf#page=59', zone: '271' },
  { id: 'newTownIntake', date: '1988-01-01', yearOnly: true, source: landWorks + 'e1-tseung-kwan-o-new-town/index.html', zone: '297' },
  { id: 'eastRoad', date: '1989-09-21', source: 'https://www.info.gov.hk/gia/general/199809/16/0916192.htm', zone: '297' },
  { id: 'borderCargo', date: borderDates.roadCargo, source: borderSources.road, zone: '260' },
  { id: 'borderRoad', date: borderDates.roadPassengers, source: borderSources.road, zone: '260' },
  { id: 'university', date: '1991-10-10', source: 'https://seng.hkust.edu.hk/node/6997', zone: '297' },
  { id: 'tinShuiWai', date: '1992-01-01', yearOnly: true, source: 'https://www.nentnda.gov.hk/textonly/sim/Summary3_Chi_.pdf#page=31', zone: '260' },
  { id: 'westRoad', date: '1997-04-30', source: 'https://www.info.gov.hk/archive/napco/p-harcross.html', zone: '251S' },
  { id: 'handover', date: '1997-07-01', source: 'https://www.legco.gov.hk/yr98-99/english/hc/papers/hc240788.htm' },
  { id: 'wanChaiLand', date: '1997-07-31', monthOnly: true, source: landWorks + 's3-central-and-wan-chai-reclamation/index.html', zone: '134S' },
  { id: 'trainA', ...rollingStockDates.a },
  { id: 'centralLand', date: '1998-06-30', monthOnly: true, source: landWorks + 's3-central-and-wan-chai-reclamation/index.html', zone: '121S' },
  { id: 'airport', date: '1998-07-06', source: 'https://www.hongkongairport.com/en/about-us/', zone: '251S' },
  { id: 'trainK', ...rollingStockDates.k },
  { id: 'sars', date: '2003-03-01', monthOnly: true, source: 'https://www.mtr.com.hk/archive/corporate/en/investor/sec/2003_form6k.htm' },
  { id: 'kowloonLand', date: '2003-06-30', yearOnly: true, source: landWorks + 's1-west-kowloon-reclamation/index.html', zone: '251S' },
  { id: 'borderIndividual', date: borderDates.individualVisits, source: borderSources.visits, zone: '271' },
  { id: 'disney', date: '2005-09-12', source: 'https://hkcorporate.hongkongdisneyland.com/about/our-company/milestones.html', zone: '251S' },
  { id: 'borderSpur', date: borderDates.spur, source: borderSources.spur, zone: '260' },
  { id: 'recession', date: '2009-01-01', yearOnly: true, source: 'https://www.info.gov.hk/gia/general/201002/24/P201002240107.htm' },
  { id: 'trainC', ...rollingStockDates.c },
  { id: 'kaiTak', date: '2013-06-01', monthOnly: true, source: 'https://www.info.gov.hk/gia/general/201405/07/P201405070317.htm', zone: '286' },
  { id: 'crossBorder', date: '2018-09-23', source: 'https://www.info.gov.hk/gia/general/202303/29/P2023032900388.htm', zone: '251S' },
  { id: 'borderRestrictions', date: '2020-02-04', source: 'https://www.info.gov.hk/gia/general/202002/05/P2020020500793.htm', zone: '271' },
  { id: 'trainQ', ...rollingStockDates.q },
  { id: 'borderSpurReturn', date: borderDates.spurReturn, source: borderSources.spurReturn, zone: '260' },
  { id: 'borderReopening', date: borderDates.fullReturn, source: borderSources.fullReturn, zone: '271' },
  { id: 'borderMultipleEntry', date: borderDates.multipleEntry, source: borderSources.multipleEntry, zone: '271' },
  { id: 'borderHuanggang', date: borderDates.huanggang, source: borderSources.huanggang, zone: '260' },
] as const
