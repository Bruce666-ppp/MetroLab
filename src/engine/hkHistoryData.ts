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

export const events = [
  { date: '1979-10-01', id: 'opening' },
  { date: '1983-07-15', id: 'electrification' },
  { date: '1988-01-01', id: 'newTownIntake', yearOnly: true },
  { date: '1997-07-01', id: 'handover' },
  { date: '1997-07-31', id: 'wanChaiLand', monthOnly: true },
  { date: '1998-06-30', id: 'centralLand', monthOnly: true },
  { date: '1998-07-06', id: 'airport' },
  { date: '2003-06-30', id: 'kowloonLand', yearOnly: true },
  { date: '2013-01-01', id: 'kaiTak', yearOnly: true },
] as const
