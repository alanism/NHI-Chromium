// Chromium resets static rulesets to the manifest defaults on extension update.
// Only change the optional set, leaving the base ad rules untouched.
async function enabled() {
  return (await chrome.declarativeNetRequest.getEnabledRulesets()).includes('privacy');
}

function apply(on) {
  return chrome.declarativeNetRequest.updateEnabledRulesets(
    on ? {enableRulesetIds:['privacy']} : {disableRulesetIds:['privacy']});
}

export async function restorePrivacy() {
  try {
    const {extraPrivacy} = await chrome.storage.local.get('extraPrivacy');
    if (typeof extraPrivacy === 'boolean' && extraPrivacy !== await enabled()) await apply(extraPrivacy);
  } catch {
    console.warn('NHI could not restore extra ad and tracker blocking. Check Settings.');
  }
}

export function setupPrivacy() {
  const toggle = document.querySelector('#extra-privacy');
  const status = document.querySelector('#privacy-status');
  async function refresh() {
    toggle.disabled = true;
    try {
      toggle.checked = await enabled();
      toggle.disabled = false;
    } catch {
      status.textContent = 'Could not check blocking. Reopen this panel to try again.';
    }
  }
  toggle.onchange = async () => {
    const on = toggle.checked;
    toggle.disabled = true;
    try {
      await apply(on);
      try {
        await chrome.storage.local.set({extraPrivacy:on});
      } catch {
        await apply(!on);
        throw new Error('Preference unavailable');
      }
      status.textContent = 'Reload open pages to see the change.';
    } catch {
      status.textContent = 'Could not save blocking settings. Check the switch and try again.';
    }
    await refresh();
  };
  chrome.storage.local.onChanged.addListener(changes=>{
    if (changes.extraPrivacy && !toggle.disabled) void refresh();
  });
  void refresh();
}
