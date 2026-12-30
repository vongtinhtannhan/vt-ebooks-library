// DjVu.js imports pngjs for PNG export, which the app does not use.
export default {
  PNG: {
    sync: {
      write(): never {
        throw new Error('PNG export is not available.');
      },
    },
  },
};
