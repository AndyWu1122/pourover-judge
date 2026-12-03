// node --import ./tests/loader/register.mjs：啟用 gstatic → npm firebase 的對應
import { register } from 'node:module';

register('./gstatic.mjs', import.meta.url);
