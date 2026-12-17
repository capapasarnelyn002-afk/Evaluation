import React from 'react';
import { BARCODE, EXT_STRIP, MARKS, MARK_SIZE, PAGE_H, PAGE_W, encodeBarcode, encodeExtended, formatSerial, type PaperTemplate } from '../../omr/template';

const PT = 0.3528;

/** One printable page of a scannable questionnaire. Drawn in millimetres, so it must be printed at 100% (actual size). */
export const PaperSheetSvg: React.FC<{ template: PaperTemplate; page: number }> = ({ template, page }) => {
  const bits = encodeBarcode(template.code, page, template.pages);
  const extended = template.layout >= 2 && template.serial ? encodeExtended(template.layout, template.serial, template.code) : [];
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox={`0 0 ${PAGE_W} ${PAGE_H}`} width={`${PAGE_W}mm`} height={`${PAGE_H}mm`} style={{ background: '#fff', display: 'block' }} fontFamily="Arial, Helvetica, sans-serif">
      {MARKS.map((mark, index) => <rect key={index} x={mark.x - MARK_SIZE / 2} y={mark.y - MARK_SIZE / 2} width={MARK_SIZE} height={MARK_SIZE} fill="#000" />)}
      {bits.map((bit, index) => bit ? <rect key={index} x={BARCODE.x0 + index * BARCODE.pitch} y={BARCODE.y - BARCODE.height / 2} width={BARCODE.size} height={BARCODE.height} fill="#000" /> : null)}
      {extended.map((bit, index) => bit ? <rect key={`e${index}`} x={EXT_STRIP.x0 + index * EXT_STRIP.pitch} y={EXT_STRIP.y - EXT_STRIP.height / 2} width={EXT_STRIP.size} height={EXT_STRIP.height} fill="#000" /> : null)}
      {template.serial && template.layout >= 2 && <text x={190} y={36.5} fontSize={8 * PT} textAnchor="end" fill="#333">Sheet no. {formatSerial(template.serial)}</text>}
      {template.serial && template.layout >= 2 && <text x={105} y={292.5} fontSize={7 * PT} textAnchor="middle" fill="#555">Sheet no. {formatSerial(template.serial)} · Page {page} of {template.pages}</text>}
      <text x={20} y={27} fontSize={13 * PT} fontWeight="bold">{template.formTitle.slice(0, 70)}</text>
      <text x={20} y={32} fontSize={8 * PT} fill="#333">Shade the circle or box completely with a dark pen. Do not write over the black squares at the corners.</text>
      <text x={190} y={32} fontSize={8 * PT} textAnchor="end" fill="#333">Page {page} of {template.pages}</text>
      {template.draw.filter(entry => entry.page === page).map((entry, index) => entry.type === 'text'
        ? <text key={index} x={entry.x} y={entry.y} fontSize={entry.size * PT} fontWeight={entry.bold ? 'bold' : 'normal'} textAnchor={entry.align === 'center' ? 'middle' : 'start'}>{entry.text}</text>
        : <rect key={index} x={entry.x} y={entry.y} width={entry.w} height={entry.h} fill="none" stroke="#000" strokeWidth={0.3} />)}
      {template.items.filter(item => item.page === page).flatMap(item => (item.options || []).map((option, index) => option.shape === 'circle'
        ? <circle key={`${item.key}-${index}`} cx={option.cx} cy={option.cy} r={option.r - 0.17} fill="none" stroke="#000" strokeWidth={0.35} />
        : <rect key={`${item.key}-${index}`} x={option.cx - option.r + 0.17} y={option.cy - option.r + 0.17} width={(option.r - 0.17) * 2} height={(option.r - 0.17) * 2} fill="none" stroke="#000" strokeWidth={0.35} />))}
    </svg>
  );
};
