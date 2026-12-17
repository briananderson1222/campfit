// Keep the tag's document free of forms, private URLs and SPA history changes.
// Only the opted-in page loads the Google script, after configuring this queue.
window.dataLayer = [];
window.gtag = function () {
  window.dataLayer.push(arguments);
};
