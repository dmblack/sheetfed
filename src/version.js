// The build replaces SHEETFED_VERSION with the Git tag or commit.
export const VERSION = typeof SHEETFED_VERSION === 'undefined' ? 'development' : SHEETFED_VERSION
