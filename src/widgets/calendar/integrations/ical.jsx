import { DateTime } from "luxon";
import { parseString } from "cal-parser";
import { useEffect } from "react";
import { useTranslation } from "next-i18next";
import { RRule } from "rrule";

import useWidgetAPI from "../../../utils/proxy/use-widget-api";
import Error from "../../../components/services/widget/error";

// https://gist.github.com/jlevy/c246006675becc446360a798e2b2d781
function simpleHash(str) {
  /* eslint-disable no-plusplus, no-bitwise */
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) - hash + str.charCodeAt(i)) | 0;
  }
  return (hash >>> 0).toString(36);
  /* eslint-disable no-plusplus, no-bitwise */
}

export default function Integration({ config, params, setEvents, hideErrors, timezone }) {
  const { t } = useTranslation();
  const { data: icalData, error: icalError } = useWidgetAPI(config, config.name, {
    refreshInterval: 300000, // 5 minutes
  });

  useEffect(() => {
    let parsedIcal;

    if (!icalError && icalData && !icalData.error) {
      parsedIcal = parseString(icalData.data);
      if (parsedIcal.events.length === 0) {
        icalData.error = { message: `'${config.name}': ${t("calendar.noEventsFound")}` };
      }
    }

    const startDate = DateTime.fromISO(params.start);
    const endDate = DateTime.fromISO(params.end);

    if (icalError || !parsedIcal || !startDate.isValid || !endDate.isValid) {
      return;
    }

    const eventsToAdd = {};
    const events = parsedIcal?.getEventsBetweenDates(startDate.toJSDate(), endDate.toJSDate());
    const now = timezone ? DateTime.now().setZone(timezone) : DateTime.now();

    events?.forEach((event) => {
      let title = `${event?.summary?.value}`;
      if (config?.params?.showName) {
        title = `${config.name}: ${title}`;
      }
      
      // FIX: The eventToAdd function is simplified to handle one day at a time.
      const eventToAdd = (date, i, type) => {
        const eventDate = timezone ? DateTime.fromJSDate(date, { zone: timezone }) : DateTime.fromJSDate(date);
        
        // FIX: The hash is now more stable and unique per occurrence.
        // It uses the event's UID (if available) and the specific occurrence date.
        const hash = simpleHash(`${event?.uid?.value ?? title}${date.toISOString()}${i}${type}`);

        // FIX: Check if the event is all-day. cal-parser provides the `isDate` property for this.
        const isAllDay = event.dtstart.isDate;

        // FIX: Improved `isCompleted` logic.
        // For all-day events, it's completed only if the entire day has passed.
        // For timed events, it's completed if the end time has passed.
        const eventEndDate = DateTime.fromJSDate(event.dtend.value, { zone: timezone });
        const isCompleted = isAllDay ? eventDate.endOf('day') < now : eventEndDate < now;

        eventsToAdd[hash] = {
          title,
          date: eventDate,
          allDay: isAllDay, // CHANGE: Add an `allDay` property for better rendering control.
          color: config?.color ?? "zinc",
          isCompleted,
          additional: event.location?.value,
          type: "ical",
        };
      };

      const recurrenceOptions = event?.recurrenceRule?.origOptions;
      if (recurrenceOptions && Object.keys(recurrenceOptions).length !== 0) {
        try {
          // Add DTSTART to the recurrence options as it's the anchor point.
          recurrenceOptions.dtstart = event.dtstart.value;
          const rule = new RRule(recurrenceOptions);
          const recurringEvents = rule.between(startDate.toJSDate(), endDate.toJSDate());

          recurringEvents.forEach((date, i) => eventToAdd(date, i, "recurring"));
          return; // Continue to the next event
        } catch (e) {
          // eslint-disable-next-line no-console
          console.error("Unable to parse recurring events from iCal: %s", e);
        }
      }

      // FIX: This part now works correctly for both single and multi-day events
      // because the buggy inner loop in `eventToAdd` has been removed.
      event.matchingDates.forEach((date, i) => eventToAdd(date, i, "single"));
    });

    setEvents((prevEvents) => ({ ...prevEvents, ...eventsToAdd }));
  }, [icalData, icalError, config, params, setEvents, timezone, t]);

  const error = icalError ?? icalData?.error;
  return error && !hideErrors && <Error error={{ message: `${config.type}: ${error.message ?? error}` }} />;
}
