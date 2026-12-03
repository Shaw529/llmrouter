import { bootstrapAdmin } from '../src/bootstrap';

bootstrapAdmin()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });