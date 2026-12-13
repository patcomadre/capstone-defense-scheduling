// Each room keeps one colour everywhere (dashboard, schedules, printable,
// email), like a calendar in Google Calendar. The colour comes from the room's
// id, so the same room always looks the same for every user.
export const ROOM_COLORS = [
  { main: '#6d4df2', bg: '#f0ecff', ink: '#3b2399' }, // violet
  { main: '#0f9d75', bg: '#e1f5ee', ink: '#085041' }, // teal
  { main: '#d85a30', bg: '#fbede7', ink: '#712b13' }, // coral
  { main: '#2f7fd8', bg: '#e6f1fb', ink: '#0c447c' }, // blue
  { main: '#d4537e', bg: '#fbeaf0', ink: '#72243e' }, // pink
  { main: '#b7791f', bg: '#fdf3df', ink: '#633806' }, // amber
  { main: '#4f8a1f', bg: '#eaf3de', ink: '#27500a' }, // green
  { main: '#8e44ad', bg: '#f4e8fa', ink: '#4f1f63' }, // purple
  { main: '#c0392b', bg: '#fcebeb', ink: '#791f1f' }, // red
  { main: '#8d6e4f', bg: '#f3ece4', ink: '#4a3622' }  // brown
];

export function roomColor(roomId) {
  const index = Math.abs(Number.parseInt(roomId, 10) || 0) % ROOM_COLORS.length;
  return ROOM_COLORS[index];
}

// CSS custom properties for a room, used as style="..." on a row or card.
export function roomStyle(roomId) {
  const c = roomColor(roomId);
  return `--room:${c.main};--room-bg:${c.bg};--room-ink:${c.ink}`;
}

// Rooms in the order they first appear, for a colour legend.
export function roomLegend(defenses) {
  const seen = new Map();
  for (const d of defenses) if (!seen.has(d.room_id)) seen.set(d.room_id, d.room_name);
  return [...seen].map(([id, name]) => ({ id, name, ...roomColor(id) }));
}
