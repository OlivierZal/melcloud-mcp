// `exports` of `cloudflare:workers` is typed after the Worker's own
// module. `wrangler types` names that module by an import without its
// extension, which the family's `nodenext` resolution does not resolve:
// the import then reads as `any`, and nothing reports it inside a
// declaration file. The types are therefore generated without it
// (`--include-main-module false`) and the module's shape is stated here:
// one default export, the Worker. `tests/types/main-module.ts` holds the
// real module to it.
declare global {
  namespace Cloudflare {
    interface GlobalProps {
      mainModule: { default: ExportedHandler }
    }
  }
}

export {}
