# A Due date has no time zone

A Task's Due date is written as the day, or the day and time, on the wall clock, `2026-12-28` or `2026-12-28T09:00`, with no offset, decided in [Todos](https://github.com/startfromco/neuron/issues/229). A Task means "on Monday" or "at nine in the morning" wherever the person is, so a Task due at 09:00 is still due at 09:00 after a flight, and a Task due "today" is never shown as yesterday on a Mac in another zone. An instant in UTC would move both.

## Consequences

Two Macs in different zones sharing a Notebook each call a timed Task Overdue at their own 09:00, so for some hours they disagree. Whatever reminds a person of a Task later ([#228](https://github.com/startfromco/neuron/issues/228)) has to turn the wall-clock time into an instant itself, on the Mac it runs on. The times Neuron records by itself, `created` and `completed`, are written the same way and are used only for order.
