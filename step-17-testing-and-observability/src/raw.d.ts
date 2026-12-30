declare module "*.html?raw" {
  const html: string;
  export default html;
}

declare module "*.md?raw" {
  const md: string;
  export default md;
}

declare module "*.css" {}
