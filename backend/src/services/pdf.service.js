const PDFDocument = require('pdfkit');

/**
 * Generate an official PDF Transfer Authorization Letter in memory using PDFKit.
 */
function generateTransferLetterPdfBuffer({
  transfer,
  student,
  studentProfile,
  approver,
  proposalRef,
}) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50 });
    const chunks = [];

    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const transferId = String(transfer._id || transfer.id).toUpperCase();
    const studentName = `${student?.first_name || ''} ${student?.last_name || ''}`.trim() || student?.email || 'Resident';
    const rollNumber = student?.registration_number || studentProfile?.roll_number || 'N/A';
    const department = studentProfile?.department || 'University Resident';
    const approverName = approver
      ? `${approver.first_name || ''} ${approver.last_name || ''}`.trim() || approver.email
      : 'Hostel Authority';
    const transferredDate = transfer.transferred_at
      ? new Date(transfer.transferred_at).toUTCString()
      : new Date().toUTCString();

    // Header banner
    doc.rect(50, 45, 495, 70).fill('#0f172a');
    doc.fillColor('#f78c30').fontSize(18).font('Helvetica-Bold').text('HOSTELSWAP — UNIVERSITY HOUSING AUTHORITY', 70, 62);
    doc.fillColor('#cbd5e1').fontSize(10).font('Helvetica').text('OFFICIAL ROOM EXCHANGE & TRANSFER AUTHORIZATION CERTIFICATE', 70, 88);

    doc.moveDown(3);
    doc.fillColor('#0f172a').fontSize(11).font('Helvetica-Bold').text(`Transfer Reference ID: #${transferId.slice(0, 12)}`);
    doc.fontSize(10).font('Helvetica').fillColor('#475569').text(`Authorization Timestamp: ${transferredDate}`);
    doc.text(`Cycle / Proposal Reference: ${proposalRef || 'Direct Vacant Room Transfer'}`);
    doc.text(`Transfer Mode: ${transfer.transfer_type === 'CYCLE' ? 'Atomic Multi-Party Swap Cycle' : 'Direct Vacant Room Allocation'}`);

    doc.moveDown(1.5);
    doc.moveTo(50, doc.y).lineTo(545, doc.y).strokeColor('#cbd5e1').stroke();
    doc.moveDown(1);

    // Resident Details Box
    doc.fillColor('#0f172a').fontSize(12).font('Helvetica-Bold').text('1. Resident Identification');
    doc.moveDown(0.5);
    doc.fontSize(10).font('Helvetica').fillColor('#1e293b');
    doc.text(`Student Full Name: ${studentName}`);
    doc.text(`University Registration No.: ${rollNumber}`);
    doc.text(`Email Address: ${student?.email || 'N/A'}`);
    doc.text(`Academic Department: ${department}`);

    doc.moveDown(1.5);

    // Bed Transition Table Box
    doc.fillColor('#0f172a').fontSize(12).font('Helvetica-Bold').text('2. Authorized Bed Reallocation');
    doc.moveDown(0.5);

    const startY = doc.y;
    doc.rect(50, startY, 240, 64).fillAndStroke('#fff1f2', '#fecdd3');
    doc.rect(305, startY, 240, 64).fillAndStroke('#ecfdf5', '#a7f3d0');

    doc.fillColor('#9f1239').fontSize(9).font('Helvetica-Bold').text('PREVIOUS ALLOCATED BED', 62, startY + 12);
    doc.fillColor('#0f172a').fontSize(12).font('Helvetica-Bold').text(transfer.old_bed_label || 'N/A', 62, startY + 30);

    doc.fillColor('#065f46').fontSize(9).font('Helvetica-Bold').text('NEW AUTHORIZED BED', 317, startY + 12);
    doc.fillColor('#0f172a').fontSize(12).font('Helvetica-Bold').text(transfer.new_bed_label || 'N/A', 317, startY + 30);

    doc.y = startY + 80;
    doc.moveDown(1);

    // Authority Approval Block
    doc.fillColor('#0f172a').fontSize(12).font('Helvetica-Bold').text('3. Administrative Verification & Clearance');
    doc.moveDown(0.5);
    doc.fontSize(10).font('Helvetica').fillColor('#334155');
    doc.text(`Authorizing Officer: ${approverName}`);
    doc.text('Inventory Status: Atomically Committed (Old Allocation Released & New Allocation Activated)');
    doc.moveDown(1);
    doc.fontSize(9).fillColor('#64748b').text(
      'This electronic certificate serves as official clearance for hostel key handover and warden register entry. Tampering with or forging this document violates University Code of Conduct.',
      { align: 'left' }
    );

    doc.end();
  });
}

module.exports = {
  generateTransferLetterPdfBuffer,
};
