// Chromium resets static rulesets to the manifest defaults on extension update.
// Each switch controls its own optional ruleset. The base ad rules stay on.
const controls = [
  {ruleset:'privacy', key:'extraPrivacy', input:'extra-privacy', status:'privacy-status'},
  {ruleset:'gpc', key:'gpc', input:'gpc', status:'gpc-status'},
];

const dnr = chrome.declarativeNetRequest;
function apply(ruleset,on) {
  return dnr.updateEnabledRulesets(
    on ? {enableRulesetIds:[ruleset]} : {disableRulesetIds:[ruleset]});
}

export async function restorePrivacy() {
  try {
    const saved = await chrome.storage.local.get(controls.map(c=>c.key));
    const active = await dnr.getEnabledRulesets();
    for (const {ruleset,key} of controls) {
      if (typeof saved[key] === 'boolean' && saved[key] !== active.includes(ruleset)) {
        await apply(ruleset,saved[key]);
      }
    }
  } catch {
    console.warn('NHI could not restore privacy preferences. Check Settings.');
  }
}

function setupSwitch({ruleset,key,input,status}) {
  const toggle = document.getElementById(input);
  const message = document.getElementById(status);
  async function refresh() {
    toggle.disabled = true;
    try {
      toggle.checked = (await dnr.getEnabledRulesets()).includes(ruleset);
      toggle.disabled = false;
    } catch {
      message.textContent = 'Could not check this setting. Reopen the panel to try again.';
    }
  }
  toggle.onchange = async () => {
    const on = toggle.checked;
    toggle.disabled = true;
    try {
      await apply(ruleset,on);
      try {
        await chrome.storage.local.set({[key]:on});
      } catch {
        await apply(ruleset,!on);
        throw new Error('Preference unavailable');
      }
      message.textContent = 'Reload open pages to see the change.';
    } catch {
      message.textContent = 'Could not save this setting. Check the switch and try again.';
    }
    await refresh();
  };
  chrome.storage.local.onChanged.addListener(changes=>{
    if (changes[key] && !toggle.disabled) void refresh();
  });
  void refresh();
}

export function setupPrivacy() {
  controls.forEach(setupSwitch);
}
