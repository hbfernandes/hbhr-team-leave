const button = document.getElementById('allow');
const status = document.getElementById('status');
button.addEventListener('click', async () => {
  button.disabled = true;
  try {
    const granted = await chrome.permissions.request({ origins: ['https://*.sharepoint.com/*'] });
    status.textContent = granted
      ? 'Access granted. Return to Team Leave and connect your file.'
      : 'Access was not granted. Return to Team Leave to use the HBHR Calendar source.';
  } catch {
    status.textContent = 'Could not request SharePoint access. Check your browser settings and try again.';
  } finally {
    button.disabled = false;
  }
});
