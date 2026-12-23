import {RaitonCommand} from "raiton/core"
import type {Command} from "commander"
import {KnowledgeCliService, type CliResult} from "../cli/service.ts"

function emit(result: CliResult, options: Record<string, any> = {}): void {
  if (result.data !== undefined) {
    if (options.json || options.ci) {
      const payload = Array.isArray(result.data)
        ? {code: result.code, data: result.data}
        : {code: result.code, ...((result.data && typeof result.data === "object") ? result.data as object : {result: result.data})}
      process.stdout.write(JSON.stringify(payload) + "\n")
    } else if (result.message) {
      process.stdout.write(`${result.message}\n`)
    } else if (typeof result.data === "string") {
      process.stdout.write(`${result.data}\n`)
    } else {
      process.stdout.write(JSON.stringify(result.data, null, 2) + "\n")
    }
  } else if (result.message) {
    if (options.json || options.ci) process.stdout.write(JSON.stringify({code: result.code, message: result.message}) + "\n")
    else process.stdout.write(`${result.message}\n`)
  }
  process.exitCode = result.code
}

export abstract class KnowledgeDomainCommand extends RaitonCommand {
  protected readonly service: KnowledgeCliService

  constructor(cli: Command, workdir: string, appdir = "") {
    super(cli, workdir, appdir)
    this.service = new KnowledgeCliService(workdir)
  }

  protected get knowledgeParent(): Command {
    const existing = this.cli.commands.find(command => command.name() === "knowledge")
    if (existing) return existing
    return this.cli
      .command("knowledge")
      .description("Connaissance et RAG (@raiton/knowledge)")
  }

  protected define(parent: Command, name: string, description: string, configure: (command: Command) => void): Command {
    const existing = parent.commands.find(command => command.name() === name)
    if (existing) {
      if ((existing as any).__raitonKnowledgeCommand) return existing
      const index = parent.commands.indexOf(existing)
      if (index >= 0) (parent.commands as Command[]).splice(index, 1)
    }
    const command = parent.command(name).description(description)
    ;(command as any).__raitonKnowledgeCommand = true
    configure(command)
    return command
  }

  protected options(command: any): Record<string, any> {
    if (command && typeof command.opts === "function") return command.opts()
    return command && typeof command === "object" ? command : {}
  }

  protected async done(result: CliResult | Promise<CliResult>, options: Record<string, any> = {}): Promise<void> {
    emit(await result, options)
  }
}

export default class KnowledgeCommand extends KnowledgeDomainCommand {
  readonly name = "knowledge"
  readonly description = "Connaissance et RAG (@raiton/knowledge)"
  readonly version = "0.1.0-beta.3"

  register(): void {
    const knowledge = this.knowledgeParent

    this.define(knowledge, "init", "Initialise @raiton/knowledge dans une application Raiton", command => {
      command
        .option("--preset <preset>", "local, team, regulated", "local")
        .option("--capabilities <liste>", "Capacités séparées par des virgules")
        .option("--mode <mode>", "single, multi")
        .option("--adapter <nom>", "Adaptateur (memory)")
        .option("--orm <orm>", "prisma, drizzle, typeorm, kysely, sequelize, generic")
        .option("--dialect <dialect>", "postgres, mysql, sqlite", "postgres")
        .option("--directory <dir>", "Répertoire de persistance", "source/database")
        .option("--dry-run", "Aucune écriture")
        .option("--yes", "Mode non interactif")
        .option("--force", "Remplace la configuration existante")
        .option("--json", "Sortie JSON")
        .action((cmd: Command) => this.done(this.service.init(this.options(cmd)), this.options(cmd)))
    })

    this.define(knowledge, "doctor", "Diagnostique la configuration, l'adaptateur, l'index et la fraîcheur", command => {
      command.option("--json", "Sortie JSON").option("--ci", "Sortie CI")
        .action((cmd: Command) => this.done(this.service.doctor(this.options(cmd)), this.options(cmd)))
    })

    this.define(knowledge, "capabilities", "Liste les capacités et leur disponibilité", command => {
      command.option("--json", "Sortie JSON")
        .action((cmd: Command) => this.done(this.service.capabilities(this.options(cmd)), this.options(cmd)))
    })

    this.define(knowledge, "ingest", "Ingère une source avec le pipeline versionné", command => {
      command
        .option("--source <id|chemin|url>", "Source existante ou dossier/URL à connecter")
        .option("--name <nom>", "Nom de la source créée")
        .option("--collection <nom|id>", "Collection cible")
        .option("--tenant <id>", "Tenant")
        .option("--force", "Réindexe même si le hash est inchangé")
        .option("--pipeline-version <version>", "Version du pipeline")
        .option("--strategy <strategy>", "fixed, heading, sentence")
        .option("--json", "Sortie JSON")
        .action((cmd: Command) => this.done(this.service.ingest(this.options(cmd)), this.options(cmd)))
    })

    this.define(knowledge, "search", "Interroge la connaissance avec citations", command => {
      command
        .option("--query <question>", "Question ou requête")
        .option("--collection <nom|id>", "Collection ciblée")
        .option("--tenant <id>", "Tenant")
        .option("--top-k <nombre>", "Nombre de passages")
        .option("--threshold <valeur>", "Seuil de confiance")
        .option("--strategy <strategy>", "hybrid, vector, lexical")
        .option("--json", "Sortie JSON")
        .action((cmd: Command) => this.done(this.service.search(this.options(cmd)), this.options(cmd)))
    })

    this.define(knowledge, "reindex", "Réindexe une source, un document ou une collection", command => {
      command
        .option("--source <id>", "Source à réindexer")
        .option("--document <id>", "Document à réindexer")
        .option("--collection <id>", "Collection à réindexer")
        .option("--reason <motif>", "Motif de réindexation")
        .option("--tenant <id>", "Tenant")
        .option("--json", "Sortie JSON")
        .action((cmd: Command) => this.done(this.service.reindex(this.options(cmd)), this.options(cmd)))
    })

    this.define(knowledge, "generate", "Génère le schéma SQL et le squelette d'adaptateur", command => {
      command
        .option("--orm <orm>", "prisma, drizzle, typeorm, kysely, sequelize, generic", "generic")
        .option("--dialect <dialect>", "postgres, mysql, sqlite", "postgres")
        .option("--out <dir>", "Répertoire de sortie", "source/database")
        .option("--prefix <prefix>", "Préfixe des tables", "")
        .option("--dry-run", "Aucune écriture")
        .option("--json", "Sortie JSON")
        .action((cmd: Command) => this.done(this.service.generate(this.options(cmd)), this.options(cmd)))
    })

    knowledge.action((cmd: Command) => this.done(this.service.doctor(this.options(cmd)), this.options(cmd)))
  }
}
