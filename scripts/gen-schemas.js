// Writes the JSON schemas for the config folder's files (see
// quickCommand.configDir) into schemas/. The button schema is taken from the
// `quickCommand.workspaceButtons` setting in package.json so the two can't
// drift apart. Run as part of `npm run build`.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const settings = pkg.contributes.configuration.properties;

// The extension reads these files as JSONC, so don't flag comments or
// trailing commas.
const base = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  allowComments: true,
  allowTrailingCommas: true,
};

// A command file is one section, so `section` on its buttons has no effect:
// VS Code warns on it and leaves it out of autocomplete.
const buttonItem = structuredClone(settings['quickCommand.workspaceButtons'].items);
buttonItem.properties.section = {
  deprecationMessage: 'Ignored in command files: each file is its own section. Split the file to make more sections.',
};

const icon = {
  oneOf: [
    {
      type: 'string',
      description: 'SVG path data (the `d` attribute of a `<path>`), drawn on a 24x24 grid',
    },
    {
      type: 'object',
      required: ['path'],
      additionalProperties: false,
      properties: {
        path: { type: 'string', description: 'SVG path data (the `d` attribute of a `<path>`)' },
        viewBox: { type: 'string', description: 'The SVG\'s viewBox, e.g. "0 0 32 32". Default: "0 0 24 24"' },
      },
    },
  ],
};

const schemas = {
  'commands.schema.json': {
    ...base,
    title: 'Quick Command buttons',
    description: 'One section of buttons, in the same format as quickCommand.workspaceButtons',
    type: 'array',
    items: buttonItem,
  },
  'config.schema.json': {
    ...base,
    title: 'Quick Command config',
    type: 'object',
    additionalProperties: false,
    properties: {
      commands: {
        type: 'array',
        items: { type: 'string' },
        uniqueItems: true,
        description:
          'Display order of the files in commands/, by name without .json. Files not listed follow alphabetically.',
      },
    },
  },
  'icons.schema.json': {
    ...base,
    title: 'Quick Command icons',
    description: 'Custom icons: maps a name (used in a button\'s `icon`) to SVG path data, drawn in the current text colour',
    type: 'object',
    additionalProperties: icon,
  },
};

fs.mkdirSync(path.join(root, 'schemas'), { recursive: true });
for (const [name, schema] of Object.entries(schemas)) {
  const out = path.join(root, 'schemas', name);
  const text = JSON.stringify(schema, null, 2) + '\n';
  if (!fs.existsSync(out) || fs.readFileSync(out, 'utf8') !== text) {
    fs.writeFileSync(out, text);
  }
}
