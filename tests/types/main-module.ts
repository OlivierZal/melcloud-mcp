import { expectTypeOf } from 'vitest'

import type { HandlerEnvironment } from '../../src/environment.ts'
import type * as mainModule from '../../src/index.ts'

// `src/main-module.d.ts` states the shape of the Worker's module by hand,
// for `exports` of `cloudflare:workers`: one default export, a handler the
// runtime can call. The real module is held to both here.
expectTypeOf<keyof typeof mainModule>().toEqualTypeOf<'default'>()
expectTypeOf<(typeof mainModule)['default']>().toExtend<
  ExportedHandler<HandlerEnvironment>
>()
