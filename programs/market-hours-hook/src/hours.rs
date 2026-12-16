//! Lunchpad's trading hours, computed from a Unix timestamp.
//!
//! The work day (Mon-Fri, 9:00-17:00 Eastern) and daylight saving are calculated here.
//! Holidays and half days aren't regular, so the admin stores them as `SpecialDay`s.

use crate::state::SpecialDay;

/// 9 a.m. Eastern, in minutes after midnight.
pub const OPEN_MINUTE: u16 = 9 * 60;
/// 5 p.m. Eastern.
pub const CLOSE_MINUTE: u16 = 17 * 60;

const DAY: i64 = 86_400;

#[derive(Debug, PartialEq, Eq)]
pub struct Eastern {
    /// Eastern calendar date, as days since 1970-01-01.
    pub day: u32,
    /// 0 = Sunday.
    pub weekday: u8,
    pub minute: u16,
}

pub fn eastern(unix: i64) -> Eastern {
    let standard = unix - 5 * 3600; // EST
    // DST changes at 2 a.m. on Sundays. Deciding by date is off by a few hours on those
    // Sundays only, when the market is closed anyway.
    let local = if is_dst(standard.div_euclid(DAY)) { standard + 3600 } else { standard };
    let day = local.div_euclid(DAY);
    Eastern {
        day: u32::try_from(day).unwrap_or(0),
        weekday: weekday(day),
        minute: (local.rem_euclid(DAY) / 60) as u16,
    }
}

/// The Eastern date of the session in progress, or `None` when the market is closed.
pub fn open_session(unix: i64, special_days: &[SpecialDay]) -> Option<u32> {
    let now = eastern(unix);
    if now.weekday == 0 || now.weekday == 6 {
        return None;
    }
    let close = special_days
        .iter()
        .find(|s| s.day == now.day)
        .map_or(CLOSE_MINUTE, |s| s.close_minute);
    (OPEN_MINUTE..close).contains(&now.minute).then_some(now.day)
}

fn weekday(day: i64) -> u8 {
    (day + 4).rem_euclid(7) as u8 // 1970-01-01 was a Thursday
}

/// Second Sunday of March until the first Sunday of November.
fn is_dst(day: i64) -> bool {
    let (month, date) = month_and_date(day);
    let first_weekday = weekday(day - (date - 1)) as i64;
    let first_sunday = 1 + (7 - first_weekday) % 7;
    match month {
        4..=10 => true,
        3 => date >= first_sunday + 7,
        11 => date < first_sunday,
        _ => false,
    }
}

/// Howard Hinnant's `civil_from_days`, without the year.
fn month_and_date(day: i64) -> (i64, i64) {
    let z = day + 719_468;
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let date = doy - (153 * mp + 2) / 5 + 1;
    (if mp < 10 { mp + 3 } else { mp - 9 }, date)
}

#[cfg(test)]
mod tests {
    use super::*;

    // Timestamps below come from `date -u -d '<UTC time>' +%s`.
    const DEC_10_2026_1400_UTC: i64 = 1_796_911_200; // Thu 9:00 EST
    const JUL_15_2026_1300_UTC: i64 = 1_784_120_400; // Wed 9:00 EDT
    const WORK_DAY: i64 = 8 * 3600;

    fn open(unix: i64) -> bool {
        open_session(unix, &[]).is_some()
    }

    #[test]
    fn winter_session_edges() {
        let bell = DEC_10_2026_1400_UTC;
        assert!(!open(bell - 1));
        assert!(open(bell));
        assert!(open(bell + WORK_DAY - 1));
        assert!(!open(bell + WORK_DAY));
    }

    #[test]
    fn summer_session_is_an_hour_earlier_in_utc() {
        let bell = JUL_15_2026_1300_UTC;
        assert!(!open(bell - 1));
        assert!(open(bell));
        assert!(!open(bell + WORK_DAY));
    }

    #[test]
    fn weekends_are_closed() {
        let noon_thu = DEC_10_2026_1400_UTC + 3 * 3600;
        assert!(open(noon_thu + DAY)); // Fri
        assert!(!open(noon_thu + 2 * DAY)); // Sat
        assert!(!open(noon_thu + 3 * DAY)); // Sun
        assert!(open(noon_thu + 4 * DAY)); // Mon
    }

    #[test]
    fn dst_switches_on_the_right_sundays() {
        // 2027: clocks go forward Mar 14 and back Nov 7.
        let mar_12 = 1_804_860_000; // Fri 2027-03-12 14:00 UTC = 9:00 EST
        assert!(!open(mar_12 - 1) && open(mar_12));
        let mar_15 = mar_12 + 3 * DAY - 3600; // Mon 13:00 UTC = 9:00 EDT
        assert!(!open(mar_15 - 1) && open(mar_15));

        let nov_5 = 1_825_419_600; // Fri 2027-11-05 13:00 UTC = 9:00 EDT
        assert!(!open(nov_5 - 1) && open(nov_5));
        let nov_8 = nov_5 + 3 * DAY + 3600; // Mon 14:00 UTC = 9:00 EST
        assert!(!open(nov_8 - 1) && open(nov_8));
    }

    #[test]
    fn special_days_close_or_shorten_the_session() {
        let bell = DEC_10_2026_1400_UTC;
        let day = eastern(bell).day;
        let holiday = [SpecialDay { day, close_minute: 0 }];
        assert_eq!(open_session(bell, &holiday), None);
        assert_eq!(open_session(bell + DAY, &holiday), Some(day + 1));

        let early = [SpecialDay { day, close_minute: 13 * 60 }];
        assert_eq!(open_session(bell + 239 * 60, &early), Some(day)); // 12:59
        assert_eq!(open_session(bell + 240 * 60, &early), None); // 13:00
    }
}
