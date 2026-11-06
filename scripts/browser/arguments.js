import path from "node:path";

export function parseArgs(
  argv,
  { artifactRoot = process.env.BROWSER_ARTIFACT_DIR } = {},
) {
  const options = defaultOptions(artifactRoot);

  for (let index = 0; index < argv.length; index += 1) {
    const result = parseArgument(argv, index, options);
    if (result.help) return { help: true };
    index = result.nextIndex;
  }

  validateOptions(options);
  return options;
}

function defaultOptions(artifactRoot) {
  return { provider: "all", target: "all", artifactRoot, serve: false };
}

function parseArgument(argv, index, options) {
  const argument = argv[index];
  if (argument === "--help" || argument === "-h") return { help: true };
  if (argument === "--serve") return parseServeFlag(options, index);

  const option = readOption(argument, argv, index);
  if (!option) throw new Error("Unknown argument: " + argument);
  setOptionValue(options, option);
  return { nextIndex: option.nextIndex };
}

function parseServeFlag(options, index) {
  if (options.serve) throw new Error("--serve may only be supplied once");
  options.serve = true;
  return { nextIndex: index };
}

function setOptionValue(options, option) {
  if (option.name === "provider") {
    options.provider = readProvider(option.value);
    return;
  }
  if (option.name === "target") {
    options.target = readTarget(option.value);
    return;
  }
  if (!option.value) throw new Error("--artifact-dir requires a path");
  options.artifactRoot = path.resolve(option.value);
}

function validateOptions(options) {
  if (options.serve && options.provider !== "all") {
    throw new Error("--serve cannot be combined with --provider");
  }
}

function readOption(argument, argv, index) {
  const names = ["provider", "target", "artifact-dir"];
  const name = names.find(
    (candidate) =>
      argument === "--" + candidate ||
      argument.startsWith("--" + candidate + "="),
  );
  if (!name) return null;

  const inlineValue = argument.includes("=")
    ? argument.slice(argument.indexOf("=") + 1)
    : undefined;
  const value = inlineValue ?? argv[index + 1];
  if (
    inlineValue === undefined &&
    (value === undefined || value.startsWith("--"))
  ) {
    throw new Error("--" + name + " requires a value");
  }
  return {
    name,
    value,
    nextIndex: inlineValue === undefined ? index + 1 : index,
  };
}

function readProvider(value) {
  if (["all", "playwright", "devtools"].includes(value)) return value;
  throw new Error("--provider must be all, playwright, or devtools");
}

function readTarget(value) {
  if (["all", "main", "logs"].includes(value)) return value;
  throw new Error("--target must be all, main, or logs");
}
