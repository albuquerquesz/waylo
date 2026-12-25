//! Tap-to-click happens in libinput, so the kernel only reports the touch. A
//! short, still touch with no physical button press is counted as a click.
//! Approach follows Recordly PR 1474.

const EV_SYN: u16 = 0;
const EV_KEY: u16 = 1;
const EV_ABS: u16 = 3;
const SYN_REPORT: u16 = 0;
const BTN_LEFT: u16 = 0x110;
const BTN_MIDDLE: u16 = 0x112;
const BTN_TOOL_QUINTTAP: u16 = 0x148;
const BTN_TOUCH: u16 = 0x14a;
const BTN_TOOL_DOUBLETAP: u16 = 0x14d;
const BTN_TOOL_TRIPLETAP: u16 = 0x14e;
const BTN_TOOL_QUADTAP: u16 = 0x14f;
const ABS_MT_SLOT: u16 = 0x2f;
pub(crate) const ABS_MT_POSITION_X: u16 = 0x35;
pub(crate) const ABS_MT_POSITION_Y: u16 = 0x36;
const ABS_MT_TRACKING_ID: u16 = 0x39;
const MAX_DURATION_MS: i64 = 180;
const MAX_TRAVEL_MM: f64 = 1.3;
const MAX_SLOTS: usize = 16;

/// The kernel only sends changed values, so positions outlive each contact.
#[derive(Clone, Copy, Default)]
struct Slot {
    x: i32,
    y: i32,
    active: bool,
    lifted: bool,
    origin: Option<(i32, i32)>,
}

pub(crate) struct TapDecoder {
    units_per_mm: (f64, f64),
    slots: [Slot; MAX_SLOTS],
    slot: usize,
    started_ms: Option<i64>,
    released_ms: Option<i64>,
    fingers: u8,
    spoiled: bool,
    pressed: bool,
}

impl TapDecoder {
    pub(crate) fn new(units_per_mm: (f64, f64)) -> Self {
        Self {
            units_per_mm,
            slots: [Slot::default(); MAX_SLOTS],
            slot: 0,
            started_ms: None,
            released_ms: None,
            fingers: 0,
            spoiled: false,
            pressed: false,
        }
    }

    /// Forgets the current touch, for when the kernel dropped events.
    pub(crate) fn reset(&mut self) {
        *self = Self::new(self.units_per_mm);
    }

    pub(crate) fn event(
        &mut self,
        time_ms: i64,
        kind: u16,
        code: u16,
        value: i32,
    ) -> Option<&'static str> {
        match kind {
            EV_KEY => self.key(time_ms, code, value),
            EV_ABS => self.axis(code, value),
            EV_SYN if code == SYN_REPORT => return self.frame(),
            _ => {}
        }
        None
    }

    fn key(&mut self, time_ms: i64, code: u16, value: i32) {
        match code {
            BTN_LEFT..=BTN_MIDDLE => {
                self.pressed = value != 0;
                self.spoiled = true;
            }
            BTN_TOUCH if value == 1 => {
                self.started_ms = Some(time_ms);
                self.spoiled = self.pressed;
            }
            BTN_TOUCH if value == 0 => self.released_ms = Some(time_ms),
            BTN_TOOL_DOUBLETAP if value == 1 => self.fingers = self.fingers.max(2),
            BTN_TOOL_TRIPLETAP if value == 1 => self.fingers = self.fingers.max(3),
            BTN_TOOL_QUADTAP | BTN_TOOL_QUINTTAP if value == 1 => self.fingers = 4,
            _ => {}
        }
    }

    fn axis(&mut self, code: u16, value: i32) {
        if code == ABS_MT_SLOT {
            self.slot = usize::try_from(value).map_or(0, |slot| slot.min(MAX_SLOTS - 1));
            return;
        }
        let slot = &mut self.slots[self.slot];
        match code {
            ABS_MT_POSITION_X => slot.x = value,
            ABS_MT_POSITION_Y => slot.y = value,
            ABS_MT_TRACKING_ID if value < 0 => slot.lifted = true,
            ABS_MT_TRACKING_ID => {
                slot.active = true;
                slot.lifted = false;
                slot.origin = None;
            }
            _ => {}
        }
    }

    fn frame(&mut self) -> Option<&'static str> {
        for slot in self.slots.iter_mut().filter(|slot| slot.active) {
            let (x, y) = *slot.origin.get_or_insert((slot.x, slot.y));
            let travel = (f64::from(slot.x - x) / self.units_per_mm.0)
                .hypot(f64::from(slot.y - y) / self.units_per_mm.1);
            self.spoiled |= travel > MAX_TRAVEL_MM;
            slot.active = !slot.lifted;
        }
        let released = self.released_ms.take()?;
        let fingers = std::mem::take(&mut self.fingers);
        let started = self.started_ms.take()?;
        if self.spoiled || released - started > MAX_DURATION_MS {
            return None;
        }
        // libinput's default map: one finger left, two right, three middle.
        match fingers {
            0 | 1 => Some("click"),
            2 => Some("right-click"),
            3 => Some("middle-click"),
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn decoder() -> TapDecoder {
        TapDecoder::new((10.0, 10.0))
    }

    fn touch(tap: &mut TapDecoder, at: i64, id: i32) {
        tap.event(at, EV_ABS, ABS_MT_TRACKING_ID, id);
        tap.event(at, EV_ABS, ABS_MT_POSITION_X, 500);
        tap.event(at, EV_ABS, ABS_MT_POSITION_Y, 300);
        tap.event(at, EV_KEY, BTN_TOUCH, 1);
        assert_eq!(tap.event(at, EV_SYN, SYN_REPORT, 0), None);
    }

    fn lift(tap: &mut TapDecoder, at: i64) -> Option<&'static str> {
        tap.event(at, EV_ABS, ABS_MT_TRACKING_ID, -1);
        tap.event(at, EV_KEY, BTN_TOUCH, 0);
        tap.event(at, EV_SYN, SYN_REPORT, 0)
    }

    #[test]
    fn short_still_touches_are_clicks_by_finger_count() {
        for (code, expected) in [
            (None, Some("click")),
            (Some(BTN_TOOL_DOUBLETAP), Some("right-click")),
            (Some(BTN_TOOL_TRIPLETAP), Some("middle-click")),
            (Some(BTN_TOOL_QUADTAP), None),
        ] {
            let mut tap = decoder();
            touch(&mut tap, 1000, 1);
            if let Some(code) = code {
                tap.event(1010, EV_KEY, code, 1);
            }
            assert_eq!(lift(&mut tap, 1100), expected);
        }
    }

    #[test]
    fn long_or_moving_touches_are_not_clicks() {
        let mut tap = decoder();
        touch(&mut tap, 1000, 1);
        assert_eq!(lift(&mut tap, 1181), None);
        touch(&mut tap, 2000, 2);
        tap.event(2010, EV_ABS, ABS_MT_POSITION_X, 520);
        tap.event(2010, EV_SYN, SYN_REPORT, 0);
        assert_eq!(lift(&mut tap, 2050), None);
        // The next touch starts from its own position.
        touch(&mut tap, 3000, 3);
        assert_eq!(lift(&mut tap, 3050), Some("click"));
    }

    #[test]
    fn physical_presses_and_dropped_events_cancel_the_tap() {
        let mut tap = decoder();
        touch(&mut tap, 1000, 1);
        tap.event(1010, EV_KEY, BTN_LEFT, 1);
        tap.event(1020, EV_KEY, BTN_LEFT, 0);
        assert_eq!(lift(&mut tap, 1050), None);
        touch(&mut tap, 2000, 2);
        tap.reset();
        assert_eq!(lift(&mut tap, 2050), None);
    }
}
