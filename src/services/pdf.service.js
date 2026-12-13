import PDFDocument from 'pdfkit';
import { roomColor } from '../../public/js/room-colors.js';
import { fmtDay, fmtTime, todayInManila } from '../utils/format.js';

// Builds the printable schedule as a PDF (A4 landscape), with the same room
// colours as the web page: a legend, then one tinted row per defense.

const PAGE = { size: 'A4', layout: 'landscape', margin: 40 };
const INK = '#1b1846';
const MUTED = '#5d5a7e';
const COLUMNS = [
  { title: 'Date', width: 95 },
  { title: 'Time', width: 135 },
  { title: 'Group / project', width: 230 },
  { title: 'Room', width: 110 },
  { title: 'Panel', width: 192 }
];

function roomLegend(defenses) {
  const seen = new Map();
  for (const d of defenses) if (!seen.has(d.room_id)) seen.set(d.room_id, d.room_name);
  return [...seen].map(([id, name]) => ({ name, ...roomColor(id) }));
}

function drawHeaderRow(doc, x, y) {
  doc.font('Helvetica-Bold').fontSize(9).fillColor(MUTED);
  let cx = x;
  for (const col of COLUMNS) {
    doc.text(col.title.toUpperCase(), cx + 10, y, { width: col.width - 14 });
    cx += col.width;
  }
  return y + 18;
}

export function buildSchedulePdf(name, defenses) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ ...PAGE, info: { Title: `Defense schedule - ${name}` } });
    const chunks = [];
    doc.on('data', chunk => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const x = PAGE.margin;
    const bottom = doc.page.height - PAGE.margin;

    doc.font('Helvetica-Bold').fontSize(9).fillColor(MUTED).text('CAPSTONE DEFENSE SCHEDULE', x, PAGE.margin, { characterSpacing: 1.5 });
    doc.font('Helvetica-Bold').fontSize(22).fillColor(INK).text(name);
    doc.font('Helvetica').fontSize(10).fillColor(MUTED).text(`Published schedules only - generated ${fmtDay(todayInManila())}`);
    doc.moveDown(0.8);

    if (!defenses.length) {
      doc.font('Helvetica').fontSize(12).fillColor(INK).text('No published defenses yet.');
      doc.end();
      return;
    }

    // Legend: one swatch per room in this schedule.
    let lx = x;
    let ly = doc.y;
    doc.fontSize(10);
    for (const room of roomLegend(defenses)) {
      const w = 18 + doc.widthOfString(room.name) + 18;
      if (lx + w > doc.page.width - PAGE.margin) { lx = x; ly += 16; }
      doc.roundedRect(lx, ly + 1, 10, 10, 2).fill(room.main);
      doc.fillColor(MUTED).text(room.name, lx + 15, ly, { lineBreak: false });
      lx += w;
    }
    let y = drawHeaderRow(doc, x, ly + 24);

    for (const d of defenses) {
      const c = roomColor(d.room_id);
      const panel = (d.panelists || []).map(p => p.name).join(', ');
      const cells = [
        fmtDay(d.defense_date),
        `${fmtTime(d.start_time)} - ${fmtTime(d.end_time)}`,
        null,
        null,
        panel
      ];
      doc.font('Helvetica').fontSize(10);
      const groupHeight = doc.font('Helvetica-Bold').heightOfString(d.group_name, { width: COLUMNS[2].width - 14 })
        + doc.font('Helvetica').heightOfString(d.project_title || '', { width: COLUMNS[2].width - 14 });
      const panelHeight = doc.heightOfString(panel, { width: COLUMNS[4].width - 14 });
      const rowHeight = Math.max(36, groupHeight + 16, panelHeight + 16);

      if (y + rowHeight > bottom) {
        doc.addPage();
        y = drawHeaderRow(doc, x, PAGE.margin);
      }

      const totalWidth = COLUMNS.reduce((sum, col) => sum + col.width, 0);
      doc.rect(x, y, totalWidth, rowHeight).fill(c.bg);
      doc.rect(x, y, 5, rowHeight).fill(c.main);

      let cx = x;
      COLUMNS.forEach((col, i) => {
        const tx = cx + 10;
        const width = col.width - 14;
        if (i === 2) {
          doc.font('Helvetica-Bold').fontSize(10).fillColor(c.ink).text(d.group_name, tx, y + 8, { width });
          doc.font('Helvetica').fontSize(9).fillColor(MUTED).text(d.project_title || '', tx, doc.y, { width });
        } else if (i === 3) {
          doc.font('Helvetica-Bold').fontSize(9);
          const chipWidth = Math.min(width, doc.widthOfString(d.room_name || '') + 16);
          doc.roundedRect(tx, y + 8, chipWidth, 16, 8).lineWidth(1).fillAndStroke('#ffffff', c.main);
          doc.fillColor(c.ink).text(d.room_name || '', tx + 8, y + 12, { width: chipWidth - 12, lineBreak: false });
        } else {
          doc.font('Helvetica').fontSize(10).fillColor(i === 4 ? MUTED : INK).text(cells[i], tx, y + 8, { width });
        }
        cx += col.width;
      });
      y += rowHeight + 4;
    }

    doc.font('Helvetica').fontSize(10).fillColor(INK).text(`Total defenses: ${defenses.length}`, x, y + 6);
    doc.end();
  });
}
