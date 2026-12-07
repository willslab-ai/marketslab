import { inspectCsv, importFieldLabels } from './csv.js';

export function chooseImportMapping(text, initial, scope) {
  const dialog = document.querySelector('#mapping-dialog');
  const delimiter = dialog.querySelector('#mapping-delimiter');
  const fields = dialog.querySelector('#mapping-fields');
  const allClosed = dialog.querySelector('#mapping-all');
  const statuses = dialog.querySelector('#mapping-statuses');
  const lot = dialog.querySelector('#mapping-lot');
  const confirm = dialog.querySelector('#mapping-confirm');
  const summary = dialog.querySelector('#mapping-summary');
  let report = initial;
  function option(value, label) {
    return new Option(label, String(value));
  }
  function populateColumns() {
    fields.replaceChildren();
    for (const [key,label] of Object.entries(importFieldLabels)) {
      const wrapper = document.createElement('label');
      const select = document.createElement('select');
      select.dataset.field = key;
      select.append(option(-1,'Unmapped'));
      report.header.forEach((h,i)=>select.append(option(i,(i+1) + '. ' + (h || 'Untitled'))));
      select.value = String(report.mapping.columns[key]);
      wrapper.append(document.createTextNode(label),select);
      fields.append(wrapper);
    }
    delimiter.value = report.mapping.delimiter;
    allClosed.checked = report.mapping.statusMode === 'all';
    lot.value = report.mapping.lotUnit;
  }
  function populateStatuses() {
    const legend = document.createElement('legend');
    legend.textContent = 'Include statuses';
    statuses.replaceChildren(legend);
    for (const [label,count] of report.statuses) {
      const wrapper = document.createElement('label'), check = document.createElement('input');
      check.type = 'checkbox'; check.value = label;
      check.checked = report.mapping.includedStatuses.includes(label);
      wrapper.append(check, document.createTextNode(' ' + label + ' (' + count + ')'));
      statuses.append(wrapper);
    }
  }
  function updatePreview() {
    statuses.disabled = allClosed.checked || report.mapping.columns.status < 0;
    const lotLabel = document.querySelector('#mapping-lot-hint');
    lotLabel.textContent = report.lotAmbiguous ? 'Unlabeled numeric lots. Suggested unit: ' + (report.suggestedLotUnit === 'acres' ? 'acres.' : 'square feet.') : '';
    const reminders = [...report.ambiguousFields,...report.missingRequired].map(label=>'Map ' + label + '.');
    if (report.lotAmbiguous) reminders.push('Confirm the numeric lot unit.');
    if (report.unrecognizedStatuses.length && !allClosed.checked) reminders.push('Review status choices for ' + report.unrecognizedStatuses.join(', ') + '.');
    summary.textContent = report.closedSales.length + ' included closed sales. ' + reminders.join(' ');
    const body = dialog.querySelector('tbody');
    body.replaceChildren();
    for (const row of report.preview) {
      const tr = body.insertRow();
      for (const value of [row.included ? 'Included' : 'Excluded', row.address,row.date,row.price,row.status,row.lot]) {
        tr.insertCell().textContent = value ?? '—';
      }
    }
    confirm.disabled = Boolean(report.missingRequired.length || report.ambiguousFields.length || report.lotAmbiguous || !report.closedSales.length);
  }
  function changed(event) {
    try {
      if (event.target === delimiter) {
        report = inspectCsv(text,{delimiter:delimiter.value},scope);
        populateColumns();
        populateStatuses();
      } else {
        const columns = Object.fromEntries([...fields.querySelectorAll('select')].map(s=>[s.dataset.field,Number(s.value)]));
        const statusChanged = event.target.dataset.field === 'status';
        const includedStatuses = statusChanged ? null : [...statuses.querySelectorAll(':checked')].map(el=>el.value);
        if (event.target.dataset.field === 'lot') lot.value = '';
        report = inspectCsv(text,{delimiter:delimiter.value,columns,statusMode:allClosed.checked ? 'all':'selected',includedStatuses,lotUnit:lot.value},scope);
        if (statusChanged) populateStatuses();
        lot.value = report.mapping.lotUnit;
      }
      updatePreview();
    } catch (error) {
      confirm.disabled = true;
      summary.textContent = error.message;
    }
  }
  populateColumns();
  populateStatuses();
  updatePreview();
  dialog.returnValue = '';
  dialog.addEventListener('change',changed);
  dialog.showModal();
  return new Promise(resolve=>dialog.addEventListener('close',()=>{
    dialog.removeEventListener('change',changed);
    resolve(dialog.returnValue === 'apply' ? report : null);
  },{once:true}));
}
