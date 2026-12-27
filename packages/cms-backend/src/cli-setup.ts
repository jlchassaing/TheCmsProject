import { runSetupWizard } from './setup-wizard';

runSetupWizard().catch((error: unknown) => {
  console.error(
    `Erreur d'installation : ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
});
