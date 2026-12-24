// Exportar una tabla a PDF (jsPDF + autotable) o a Word (docx).
// Las librerías se cargan solo al hacer clic, para no hacer más pesada la app.
//
// reporte = {
//   titulo, subtitulo, archivo,          // textos y nombre del archivo sin extensión
//   columnas: ["Fecha", ...],
//   filas: [["01/12/2026", ...], ...],
//   totales: ["", "Total", ...] | null,  // fila final opcional
//   alinearDerecha: [5, 6],              // índices de columnas numéricas
// }

const EMPRESA = "Secar G S.A.C.";
const ahoraTexto = () =>
  new Date().toLocaleString("es-PE", { dateStyle: "short", timeStyle: "short" });

function descargar(blob, nombre) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export async function exportarPDF(rep) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const ancho = doc.internal.pageSize.getWidth();

  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.text(rep.titulo, 40, 46);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(90);
  doc.text(`${EMPRESA} · ${rep.subtitulo}`, 40, 64);
  doc.text(`Generado: ${ahoraTexto()}`, ancho - 40, 46, { align: "right" });

  const derecha = Object.fromEntries((rep.alinearDerecha || []).map((i) => [i, { halign: "right" }]));
  autoTable(doc, {
    startY: 80,
    head: [rep.columnas],
    body: rep.filas,
    foot: rep.totales ? [rep.totales] : undefined,
    showFoot: "lastPage",
    styles: { font: "helvetica", fontSize: 9, cellPadding: 5 },
    headStyles: { fillColor: [30, 41, 59], textColor: 255 },
    footStyles: { fillColor: [226, 232, 240], textColor: 20, fontStyle: "bold" },
    alternateRowStyles: { fillColor: [246, 247, 250] },
    columnStyles: derecha,
    margin: { left: 40, right: 40 },
    didDrawPage: () => {
      const alto = doc.internal.pageSize.getHeight();
      doc.setFontSize(8);
      doc.setTextColor(140);
      doc.text(`Página ${doc.getNumberOfPages()}`, ancho - 40, alto - 20, { align: "right" });
    },
  });

  doc.save(`${rep.archivo}.pdf`);
}

export async function exportarWord(rep) {
  const d = await import("docx");
  const {
    Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell,
    WidthType, AlignmentType, ShadingType, PageOrientation, BorderStyle,
  } = d;

  const derecha = new Set(rep.alinearDerecha || []);
  const borde = { style: BorderStyle.SINGLE, size: 4, color: "D5D9E0" };
  const bordes = { top: borde, bottom: borde, left: borde, right: borde };

  const celda = (texto, i, { cabecera = false, pie = false, par = false } = {}) =>
    new TableCell({
      borders: bordes,
      shading: cabecera
        ? { type: ShadingType.CLEAR, color: "auto", fill: "1E293B" }
        : pie
        ? { type: ShadingType.CLEAR, color: "auto", fill: "E2E8F0" }
        : par
        ? { type: ShadingType.CLEAR, color: "auto", fill: "F6F7FA" }
        : undefined,
      margins: { top: 60, bottom: 60, left: 90, right: 90 },
      children: [
        new Paragraph({
          alignment: derecha.has(i) && !cabecera ? AlignmentType.RIGHT : AlignmentType.LEFT,
          children: [
            new TextRun({
              text: String(texto ?? ""),
              bold: cabecera || pie,
              color: cabecera ? "FFFFFF" : "1F2430",
              size: 18,
              font: "Calibri",
            }),
          ],
        }),
      ],
    });

  const filas = [
    new TableRow({ tableHeader: true, children: rep.columnas.map((c, i) => celda(c, i, { cabecera: true })) }),
    ...rep.filas.map((f, k) => new TableRow({ children: f.map((c, i) => celda(c, i, { par: k % 2 === 1 })) })),
  ];
  if (rep.totales) filas.push(new TableRow({ children: rep.totales.map((c, i) => celda(c, i, { pie: true })) }));

  const documento = new Document({
    creator: EMPRESA,
    title: rep.titulo,
    sections: [
      {
        properties: { page: { size: { orientation: PageOrientation.LANDSCAPE } } },
        children: [
          new Paragraph({ children: [new TextRun({ text: rep.titulo, bold: true, size: 32, font: "Calibri" })] }),
          new Paragraph({
            spacing: { after: 200 },
            children: [
              new TextRun({ text: `${EMPRESA} · ${rep.subtitulo} · Generado: ${ahoraTexto()}`, color: "5A5F6B", size: 20, font: "Calibri" }),
            ],
          }),
          new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: filas }),
        ],
      },
    ],
  });

  descargar(await Packer.toBlob(documento), `${rep.archivo}.docx`);
}
