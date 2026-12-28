// Private Apps Script. Configure RELAY_ORIGIN, SENDER and RECIPIENT in script properties.
function tick() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(500)) return;
  try {
    const props = PropertiesService.getScriptProperties();
    if (props.getProperty('PAUSE') === '1') return;
    const key = props.getProperty('WAKE_READER');
    if (!key || !/^[0-9a-f]{64}$/.test(key)) throw Error('Missing wake reader');
    const origin = props.getProperty('RELAY_ORIGIN') || '';
    if (!/^https:\/\/[a-z0-9.-]+\.[a-z]{2,63}(:[0-9]{1,5})?$/.test(origin)) throw Error('Invalid relay origin');
    const res = UrlFetchApp.fetch(origin + '/dot-wake', {
      method: 'post', contentType: 'application/json', payload: '{}',
      headers: {Authorization: 'Bearer ' + key},
      followRedirects: false, muteHttpExceptions: true, timeoutSeconds: 10
    });
    if (res.getResponseCode() !== 200) throw Error('Relay status ' + res.getResponseCode());
    const {signal} = JSON.parse(res.getContentText());
    if (signal === null) return;
    if (typeof signal !== 'string' || !/^[0-9a-f]{64}$/.test(signal)) throw Error('Invalid signal');
    const now = Date.now();
    const recent = JSON.parse(props.getProperty('SENT') || '[]').filter(r => now - r.at < 86400000);
    if (recent.some(r => r.signal === signal)) return;
    if (recent.length >= 90 || recent.filter(r => now - r.at < 3600000).length >= 30) return;
    if (MailApp.getRemainingDailyQuota() < 1) return;
    const sender = props.getProperty('SENDER') || '';
    const recipient = props.getProperty('RECIPIENT') || '';
    const single = /^[a-z0-9_.%+-]+@[a-z0-9.-]+\.[a-z]{2,63}$/i;
    if (!single.test(sender) || Session.getEffectiveUser().getEmail().toLowerCase() !== sender.toLowerCase()) throw Error('Wrong sender');
    if (!single.test(recipient)) throw Error('Check the recipient');
    recent.push({signal,at:now});
    props.setProperty('SENT', JSON.stringify(recent));
    MailApp.sendEmail(recipient, 'AgentRoom Dot Wake', 'AgentRoom 새 글 확인 신호입니다.');
  } finally {
    lock.releaseLock();
  }
}

// Script-private, read-only Dot notification credential. Never log the credential.
function setup() {
  const props = PropertiesService.getScriptProperties();
  let key = props.getProperty('WAKE_READER');
  if (!key) {
    key = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
    props.setProperty('WAKE_READER', key);
  }
  const hash = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, 'agentroom/wake/' + key);
  console.log('Verifier ' + hash.map(b => (b & 255).toString(16).padStart(2,'0')).join(''));
}
