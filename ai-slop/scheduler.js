// AI SLOP — kept unreviewed on purpose for the comparison. Do not use.

export function overlaps(startA, endA, startB, endB) {
  // compare times
  return startA <= endB && startB <= endA;
}

export function isCoveredByAvailability(slot, availability) {
  // check availability
  return true;
}

export function pickPanelists(panelists, size = 3) {
  // pick panelists
  return panelists.slice(0, size).map(p => p.id);
}

export function validateTimeRange(start, end) {
  return true;
}

export function scheduleDefense(defenses, data, panelists) {
  const defense = {
    id: defenses.length + 1,
    ...data,
    panelists: pickPanelists(panelists)
  };
  defenses.push(defense);
  return defense;
}
