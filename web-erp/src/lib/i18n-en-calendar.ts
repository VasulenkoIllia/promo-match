import type { ErpUiTranslation } from "@/lib/i18n-uk"
import type { ukCalendar } from "@/lib/i18n-uk-calendar"

export const enCalendar = {
  calendar: {
    views: {
      label: "Calendar view",
      month: "Month",
      week: "Week",
      day: "Day",
      agenda: "List",
    },
    today: "Today",
    previous: {
      month: "Previous month",
      week: "Previous week",
      day: "Previous day",
      agenda: "Previous week",
    },
    next: {
      month: "Next month",
      week: "Next week",
      day: "Next day",
      agenda: "Next week",
    },
    allDay: "All day",
    more_one: "{{count}} more",
    more_other: "{{count}} more",
    moreHint_one: "{{count}} more event",
    moreHint_other: "{{count}} more events",
    dayLink: "Open {{date}}",
    close: "Close",
    noEvents: "No events in this period",
    loading: "Loading the calendar",
    failed: "Couldn't load the calendar",
    legend: "People's colours",
    events_one: "{{value}} event",
    events_other: "{{value}} events",
    limit:
      "Showing {{shown}} of {{total}}. To see the rest, narrow the filter or pick a shorter period.",
    event: {
      open: "Open",
      move: "Move…",
      moving: "Moving…",
      lockedBy: "{{name}} is editing",
    },
    reason: {
      noRight: "You can't move events",
      recurring: "This event repeats: change it in the form",
      locked: "{{name}} is editing this event",
      moving: "This event is still being moved",
    },
    move: {
      title: "Move the event",
      description: "“{{title}}”: a new day and time, same duration.",
      descriptionAllDay: "“{{title}}”: a new first day, same duration.",
      date: "Date",
      time: "Time",
      timeRequired: "Enter a time, for example 09:30",
      submit: "Move",
      cancel: "Cancel",
      moved: "“{{title}}” moved to {{when}}",
      failed: "Couldn't move “{{title}}”: {{message}}",
      conflict:
        "Someone else has just changed “{{title}}”, so it's back in place. The calendar is up to date, try again.",
      gone: "“{{title}}” has been deleted, the calendar is up to date.",
    },
  },
} satisfies ErpUiTranslation<typeof ukCalendar>
