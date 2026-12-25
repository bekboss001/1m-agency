// Лист A4 с QR-кодом для входа. Рисуется векторно: печатается чётко.

import { embedPdfFont } from './pdfFont'
import { codeText } from './office'

export async function officeSheet(code) {
  const [{ jsPDF }, { default: qrcode }] = await Promise.all([import('jspdf'), import('qrcode-generator')])
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  await embedPdfFont(doc)

  // M: код читается, даже если лист немного помят или под плёнкой.
  const qr = qrcode(0, 'M')
  qr.addData(codeText(code))
  qr.make()
  const n = qr.getModuleCount()
  const side = 130
  const cell = side / n
  const left = (210 - side) / 2
  const top = 82

  doc.setTextColor('#111111')
  doc.setFont('A700', 'normal')
  doc.setFontSize(34)
  doc.text('Отметка в офисе', 105, 46, { align: 'center' })
  doc.setFont('A400', 'normal')
  doc.setFontSize(15)
  doc.text('Рабочий день начинается в 10:00', 105, 58, { align: 'center' })

  doc.setFillColor('#111111')
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!qr.isDark(r, c)) continue
      // Соседние клетки сливаем в полосу, иначе между ними видны белые нити.
      let w = 1
      while (c + w < n && qr.isDark(r, c + w)) w++
      doc.rect(left + c * cell, top + r * cell, w * cell, cell + 0.02, 'F')
      c += w - 1
    }
  }
  doc.setFontSize(15)
  doc.text('Откройте приложение 1M и нажмите', 105, 234, { align: 'center' })
  doc.setFont('A700', 'normal')
  doc.text('«Отметиться в офисе»', 105, 243, { align: 'center' })
  return new File([doc.output('blob')], '1M отметка в офисе.pdf', { type: 'application/pdf' })
}
