const {
  Client,
  GatewayIntentBits,
  SlashCommandBuilder,
  REST,
  Routes,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  PermissionFlagsBits
} = require('discord.js');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const TOKEN = process.env.DISCORD_TOKEN;
const CLIENT_ID = process.env.CLIENT_ID;
const GUILD_ID = process.env.GUILD_ID;

const KEYS_FILE = path.join(__dirname, 'keys.json');
const ACCESS_FILE = path.join(__dirname, 'bot_admins.json');

const BRAND_NAME = 'BENOSCRIPT';
const BOT_NAME = 'Sytem';
const THEME_COLOR = 0x7C3AED;
const SUCCESS_COLOR = 0x10B981;
const WARN_COLOR = 0xF59E0B;
const DANGER_COLOR = 0xEF4444;

function loadJsonMap(filePath) {
  try {
    if (!fs.existsSync(filePath)) {
      fs.writeFileSync(filePath, JSON.stringify({}, null, 2), 'utf8');
      return new Map();
    }
    const content = fs.readFileSync(filePath, 'utf8').trim();
    if (!content) return new Map();
    const raw = JSON.parse(content);
    return new Map(Object.entries(raw));
  } catch (err) {
    console.error(`Erreur chargement ${path.basename(filePath)} :`, err);
    return new Map();
  }
}

function saveJsonMap(filePath, map) {
  try {
    const obj = Object.fromEntries(map.entries());
    fs.writeFileSync(filePath, JSON.stringify(obj, null, 2), 'utf8');
  } catch (err) {
    console.error(`Erreur sauvegarde ${path.basename(filePath)} :`, err);
  }
}

const keysStore = loadJsonMap(KEYS_FILE);
const authorizedUsers = loadJsonMap(ACCESS_FILE);

function isBotOwnerOrAdmin(interaction) {
  if (!interaction.guild || !interaction.member) return false;
  return (
    interaction.guild.ownerId === interaction.user.id ||
    interaction.member.permissions.has(PermissionFlagsBits.Administrator)
  );
}

function hasBotAccess(interaction) {
  return (
    isBotOwnerOrAdmin(interaction) ||
    authorizedUsers.has(interaction.user.id)
  );
}

function canGenerateKeys(interaction) {
  if (!interaction.member) return false;
  return (
    hasBotAccess(interaction) ||
    interaction.member.permissions.has(PermissionFlagsBits.ManageRoles) ||
    interaction.member.roles.cache.some(r => r.name.toLowerCase() === 'revendeur')
  );
}

function findRoleByName(guild, roleName) {
  if (!guild || !roleName) return null;
  return guild.roles.cache.find(r => r.name.toLowerCase() === roleName.toLowerCase()) || null;
}

async function syncAccessRole(guild, userId, roleType, shouldHave) {
  if (!guild || !userId) return;
  const targetRoleName = roleType === 'revendeur' ? 'revendeur' : 'client';
  const role = findRoleByName(guild, targetRoleName);
  if (!role) return;

  try {
    const member = await guild.members.fetch(userId).catch(() => null);
    if (!member) return;

    if (shouldHave && !member.roles.cache.has(role.id)) {
      await member.roles.add(role);
    } else if (!shouldHave && member.roles.cache.has(role.id)) {
      await member.roles.remove(role);
    }
  } catch (err) {
    console.error(`Erreur synchronisation rôle (${targetRoleName}) :`, err);
  }
}

async function sendLog(guild, title, description, color = THEME_COLOR) {
  if (!guild) return;
  const logChannel = guild.channels.cache.find(
    c =>
      c.isTextBased() &&
      (c.name === 'logs-sytem' || c.name === 'logs-benoscript')
  );
  if (!logChannel) return;

  const logEmbed = new EmbedBuilder()
    .setColor(color)
    .setAuthor({ name: `${BRAND_NAME} • ${BOT_NAME} Logs` })
    .setTitle(title)
    .setDescription(description)
    .setFooter({ text: `${BRAND_NAME} • ${BOT_NAME} Audit System` })
    .setTimestamp();

  await logChannel.send({ embeds: [logEmbed] }).catch(() => {});
}

function buildKeyCredentialsEmbed(entry, titleText, introText) {
  const roleLabel = entry.roleType === 'revendeur' ? 'Revendeur' : 'Client';
  return new EmbedBuilder()
    .setColor(THEME_COLOR)
    .setAuthor({ name: `${BRAND_NAME} • ${BOT_NAME}` })
    .setTitle(titleText)
    .setDescription(introText)
    .addFields(
      { name: '👤 Identifiant', value: `\`${entry.username}\``, inline: true },
      { name: '🔒 Mot de passe', value: `\`${entry.password}\``, inline: true },
      { name: '⏳ Durée', value: `\`${entry.duration}\``, inline: true },
      { name: '🎟️ Clé d’activation', value: `\`${entry.key}\``, inline: false },
      {
        name: '⚡ Étape suivante',
        value: `Utilise \`/key redeem cle:${entry.key}\` sur le serveur pour activer ton accès et recevoir le rôle **${roleLabel}**.`,
        inline: false
      }
    )
    .setFooter({ text: `${BRAND_NAME} • Garde tes identifiants confidentiels` })
    .setTimestamp();
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers
  ]
});

const commands = [
  new SlashCommandBuilder()
    .setName('panel-vente')
    .setDescription('Afficher l’interface boutique, support et revendeurs BENOSCRIPT')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

  new SlashCommandBuilder()
    .setName('stats')
    .setDescription('Afficher les statistiques complètes des clés BENOSCRIPT'),

  new SlashCommandBuilder()
    .setName('release')
    .setDescription('Publier une annonce de mise à jour BENOSCRIPT')
    .addStringOption(opt =>
      opt.setName('version').setDescription('Numéro ou nom de version (ex: v1.2)').setRequired(true)
    )
    .addStringOption(opt =>
      opt.setName('notes').setDescription('Détails des nouveautés ou améliorations').setRequired(true)
    )
    .addChannelOption(opt =>
      opt
        .setName('salon')
        .setDescription('Salon cible (par défaut : salon actuel)')
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        .setRequired(false)
    ),

  new SlashCommandBuilder()
    .setName('bot-access')
    .setDescription('Gérer les personnes autorisées à utiliser Sytem')
    .addSubcommand(sub =>
      sub
        .setName('add')
        .setDescription('Autoriser un membre à utiliser les commandes de gestion')
        .addUserOption(opt =>
          opt.setName('utilisateur').setDescription('Membre à autoriser').setRequired(true)
        )
    )
    .addSubcommand(sub =>
      sub
        .setName('remove')
        .setDescription('Retirer l’accès au bot d’un membre')
        .addUserOption(opt =>
          opt.setName('utilisateur').setDescription('Membre à retirer').setRequired(true)
        )
    )
    .addSubcommand(sub =>
      sub
        .setName('list')
        .setDescription('Voir la liste des membres autorisés')
    ),

  new SlashCommandBuilder()
    .setName('key')
    .setDescription('Gérer les clés, identifiants et accès BENOSCRIPT')
    .addSubcommand(sub =>
      sub
        .setName('generate')
        .setDescription('Créer un accès avec identifiant, mot de passe et clé puis envoyer en MP')
        .addUserOption(opt =>
          opt.setName('utilisateur').setDescription('Client ou revendeur cible').setRequired(true)
        )
        .addStringOption(opt =>
          opt.setName('nom').setDescription('Nom d’utilisateur / identifiant').setRequired(true)
        )
        .addStringOption(opt =>
          opt.setName('motdepasse').setDescription('Mot de passe d’accès').setRequired(true)
        )
        .addStringOption(opt =>
          opt.setName('duree').setDescription('Durée (ex: 7d, 30d, lifetime)').setRequired(true)
        )
        .addStringOption(opt =>
          opt
            .setName('type')
            .setDescription('Rôle attribué lors de l’activation')
            .addChoices(
              { name: 'Client', value: 'client' },
              { name: 'Revendeur', value: 'revendeur' }
            )
            .setRequired(false)
        )
    )
    .addSubcommand(sub =>
      sub
        .setName('assign')
        .setDescription('Assigner ou réassigner une clé existante à un membre')
        .addStringOption(opt =>
          opt.setName('cle').setDescription('Clé au format BNS-XXXXXXXX').setRequired(true)
        )
        .addUserOption(opt =>
          opt.setName('utilisateur').setDescription('Membre assigné à la clé').setRequired(true)
        )
    )
    .addSubcommand(sub =>
      sub
        .setName('redeem')
        .setDescription('Activer sa clé BENOSCRIPT et recevoir son rôle')
        .addStringOption(opt =>
          opt.setName('cle').setDescription('Clé au format BNS-XXXXXXXX').setRequired(true)
        )
    )
    .addSubcommand(sub =>
      sub
        .setName('ban')
        .setDescription('Bannir une clé BENOSCRIPT et retirer le rôle associé')
        .addStringOption(opt =>
          opt.setName('cle').setDescription('Clé à bannir (ex: BNS-1234ABCD)').setRequired(true)
        )
        .addStringOption(opt =>
          opt.setName('raison').setDescription('Raison du bannissement').setRequired(false)
        )
    )
    .addSubcommand(sub =>
      sub
        .setName('unban')
        .setDescription('Débannir une clé BENOSCRIPT')
        .addStringOption(opt =>
          opt.setName('cle').setDescription('Clé à débannir').setRequired(true)
        )
    )
    .addSubcommand(sub =>
      sub
        .setName('revoke')
        .setDescription('Supprimer définitivement une clé et retirer le rôle associé')
        .addStringOption(opt =>
          opt.setName('cle').setDescription('Clé à supprimer').setRequired(true)
        )
    )
    .addSubcommand(sub =>
      sub
        .setName('info')
        .setDescription('Consulter les informations d’une clé BENOSCRIPT')
        .addStringOption(opt =>
          opt.setName('cle').setDescription('Clé à vérifier').setRequired(true)
        )
    )
    .addSubcommand(sub =>
      sub
        .setName('list')
        .setDescription('Lister les clés BENOSCRIPT enregistrées')
        .addStringOption(opt =>
          opt
            .setName('statut')
            .setDescription('Filtrer par statut')
            .addChoices(
              { name: 'Toutes', value: 'all' },
              { name: 'Disponibles', value: 'available' },
              { name: 'Utilisées', value: 'used' },
              { name: 'Bannies', value: 'banned' }
            )
            .setRequired(false)
        )
        .addUserOption(opt =>
          opt
            .setName('utilisateur')
            .setDescription('Filtrer par membre assigné ou activant')
            .setRequired(false)
        )
    )
].map(cmd => cmd.toJSON());

async function registerCommands() {
  if (!TOKEN || !CLIENT_ID) {
    console.error('DISCORD_TOKEN ou CLIENT_ID manquant dans les variables d’environnement.');
    return;
  }
  const rest = new REST({ version: '10' }).setToken(TOKEN);
  if (GUILD_ID) {
    await rest.put(Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID), { body: commands });
  } else {
    await rest.put(Routes.applicationCommands(CLIENT_ID), { body: commands });
  }
}

client.once('clientReady', async () => {
  console.log(`${BOT_NAME} connecté en tant que ${client.user.tag}`);
  try {
    await registerCommands();
    console.log('Commandes slash enregistrées.');
  } catch (err) {
    console.error('Erreur enregistrement commandes :', err);
  }
});

client.on('guildMemberAdd', async (member) => {
  const membreRole = findRoleByName(member.guild, 'membre');
  if (!membreRole) return;

  try {
    await member.roles.add(membreRole);
  } catch (err) {
    console.error('Impossible d’ajouter le rôle Membre :', err);
  }
});

client.on('interactionCreate', async (interaction) => {
  try {
    if (interaction.isButton() && interaction.customId.startsWith('ticket_open_')) {
      if (!interaction.guild) return;

      const categoryKey = interaction.customId.replace('ticket_open_', '');
      const categories = {
        achat: {
          label: 'Achat Accès',
          guide: 'Indique la formule souhaitée (`7d`, `30d`, `lifetime`) et ton moyen de paiement.'
        },
        support: {
          label: 'Support Technique',
          guide: 'Décris ton problème ou l’étape où tu as besoin d’aide.'
        },
        revendeur: {
          label: 'Candidature Revendeur',
          guide: 'Présente ton expérience, ta communauté et ta disponibilité.'
        }
      };

      const selected = categories[categoryKey] || categories.support;
      const cleanUser = interaction.user.username.toLowerCase().replace(/[^a-z0-9]/g, '') || 'membre';
      const channelName = `${categoryKey}-${cleanUser}`.slice(0, 95);

      const existing = interaction.guild.channels.cache.find(c => c.name === channelName);
      if (existing) {
        return interaction.reply({
          content: `Tu as déjà un ticket ouvert ici : <#${existing.id}>`,
          ephemeral: true
        });
      }

      const ticketChannel = await interaction.guild.channels.create({
        name: channelName,
        type: ChannelType.GuildText,
        permissionOverwrites: [
          {
            id: interaction.guild.roles.everyone.id,
            deny: [PermissionFlagsBits.ViewChannel]
          },
          {
            id: interaction.user.id,
            allow: [
              PermissionFlagsBits.ViewChannel,
              PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.ReadMessageHistory
            ]
          },
          {
            id: client.user.id,
            allow: [
              PermissionFlagsBits.ViewChannel,
              PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.ManageChannels
            ]
          }
        ]
      });

      const ticketEmbed = new EmbedBuilder()
        .setColor(THEME_COLOR)
        .setAuthor({ name: `${BRAND_NAME} • ${BOT_NAME} Tickets` })
        .setTitle(`🎫 ${selected.label}`)
        .setDescription(
          `Bienvenue <@${interaction.user.id}>, ton salon privé est ouvert.\n\n` +
          `▸ ${selected.guide}\n` +
          `▸ Un membre de l’équipe te répondra dès que possible.`
        )
        .setFooter({ text: `${BRAND_NAME} • ${BOT_NAME}` })
        .setTimestamp();

      const closeRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('ticket_close')
          .setLabel('🔒 Fermer le ticket')
          .setStyle(ButtonStyle.Danger)
      );

      await ticketChannel.send({
        content: `<@${interaction.user.id}>`,
        embeds: [ticketEmbed],
        components: [closeRow]
      });

      return interaction.reply({
        content: `✅ Ton ticket **${selected.label}** a été créé : <#${ticketChannel.id}>`,
        ephemeral: true
      });
    }

    if (interaction.isButton() && interaction.customId === 'ticket_close') {
      const disabledRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('ticket_close')
          .setLabel('🔒 Fermeture en cours...')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(true)
      );

      await interaction.update({ components: [disabledRow] }).catch(async () => {
        await interaction.reply({ content: 'Fermeture du ticket dans 3 secondes...' }).catch(() => {});
      });

      setTimeout(() => {
        interaction.channel?.delete().catch(() => {});
      }, 3000);
      return;
    }

    if (!interaction.isChatInputCommand()) return;

    if (interaction.commandName === 'panel-vente') {
      const panelEmbed = new EmbedBuilder()
        .setColor(THEME_COLOR)
        .setAuthor({ name: `${BRAND_NAME} • Portail Officiel` })
        .setTitle(`⚡ ${BRAND_NAME} • Vente, Support & Revendeurs`)
        .setDescription(
          `Bienvenue sur l’espace **${BRAND_NAME}** géré par **${BOT_NAME}**.\n` +
          'Choisis une option ci-dessous pour ouvrir un ticket privé :'
        )
        .addFields(
          { name: '🛒 Achat', value: 'Commander un accès Client.', inline: true },
          { name: '🛠️ Support', value: 'Obtenir de l’aide.', inline: true },
          { name: '🤝 Revendeur', value: 'Postuler comme revendeur.', inline: true },
          {
            name: '🎟️ Activation d’une clé',
            value: 'Après réception de tes identifiants en MP, utilise `/key redeem cle:<clé>` sur le serveur.',
            inline: false
          }
        )
        .setFooter({ text: `${BRAND_NAME} • ${BOT_NAME}` })
        .setTimestamp();

      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('ticket_open_achat')
          .setLabel('🛒 Acheter')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId('ticket_open_support')
          .setLabel('🛠️ Support')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId('ticket_open_revendeur')
          .setLabel('🤝 Revendeur')
          .setStyle(ButtonStyle.Secondary)
      );

      return interaction.reply({ embeds: [panelEmbed], components: [row] });
    }

    if (interaction.commandName === 'stats') {
      if (!hasBotAccess(interaction)) {
        return interaction.reply({
          content: 'Tu n’as pas l’accès requis pour consulter les statistiques.',
          ephemeral: true
        });
      }

      const allKeys = Array.from(keysStore.values());
      const total = allKeys.length;
      const banned = allKeys.filter(k => k.banned).length;
      const used = allKeys.filter(k => !k.banned && k.used).length;
      const available = allKeys.filter(k => !k.banned && !k.used).length;
      const clients = allKeys.filter(k => k.roleType === 'client').length;
      const resellers = allKeys.filter(k => k.roleType === 'revendeur').length;

      const statsEmbed = new EmbedBuilder()
        .setColor(THEME_COLOR)
        .setAuthor({ name: `${BRAND_NAME} • ${BOT_NAME}` })
        .setTitle('📊 Tableau des Statistiques')
        .setDescription('Aperçu en temps réel des clés et accès enregistrés :')
        .addFields(
          { name: '🎟️ Total', value: `\`${total}\``, inline: true },
          { name: '🟡 Disponibles', value: `\`${available}\``, inline: true },
          { name: '🟢 Utilisées', value: `\`${used}\``, inline: true },
          { name: '⛔ Bannies', value: `\`${banned}\``, inline: true },
          { name: '👤 Clients', value: `\`${clients}\``, inline: true },
          { name: '🤝 Revendeurs', value: `\`${resellers}\``, inline: true }
        )
        .setFooter({ text: `${BRAND_NAME} • ${BOT_NAME}` })
        .setTimestamp();

      return interaction.reply({ embeds: [statsEmbed], ephemeral: true });
    }

    if (interaction.commandName === 'release') {
      if (!hasBotAccess(interaction)) {
        return interaction.reply({
          content: 'Tu n’as pas l’accès requis pour publier une annonce.',
          ephemeral: true
        });
      }

      const version = interaction.options.getString('version').trim();
      const notes = interaction.options.getString('notes').trim();
      const targetChannel = interaction.options.getChannel('salon') || interaction.channel;

      const releaseEmbed = new EmbedBuilder()
        .setColor(THEME_COLOR)
        .setAuthor({ name: `${BRAND_NAME} • Nouveautés` })
        .setTitle(`🚀 Mise à jour ${version}`)
        .setDescription(notes)
        .setFooter({ text: `Publié par ${interaction.user.tag} • ${BOT_NAME}` })
        .setTimestamp();

      await targetChannel.send({ embeds: [releaseEmbed] });
      return interaction.reply({
        content: `✅ Annonce **${version}** publiée dans <#${targetChannel.id}>.`,
        ephemeral: true
      });
    }

    if (interaction.commandName === 'bot-access') {
      if (!isBotOwnerOrAdmin(interaction)) {
        return interaction.reply({
          content: 'Seul l’administrateur ou le propriétaire du serveur peut gérer l’accès à Sytem.',
          ephemeral: true
        });
      }

      const sub = interaction.options.getSubcommand();

      if (sub === 'add') {
        const targetUser = interaction.options.getUser('utilisateur');
        authorizedUsers.set(targetUser.id, {
          userId: targetUser.id,
          addedBy: interaction.user.id,
          addedAt: Date.now()
        });
        saveJsonMap(ACCESS_FILE, authorizedUsers);

        await sendLog(
          interaction.guild,
          '🛡️ Accès Bot Ajouté',
          `Par <@${interaction.user.id}> → <@${targetUser.id}>`,
          SUCCESS_COLOR
        );

        return interaction.reply({
          content: `✅ <@${targetUser.id}> est désormais autorisé sur **${BOT_NAME}**.`,
          ephemeral: true
        });
      }

      if (sub === 'remove') {
        const targetUser = interaction.options.getUser('utilisateur');
        if (!authorizedUsers.has(targetUser.id)) {
          return interaction.reply({
            content: `<@${targetUser.id}> ne figure pas dans la liste des membres autorisés.`,
            ephemeral: true
          });
        }

        authorizedUsers.delete(targetUser.id);
        saveJsonMap(ACCESS_FILE, authorizedUsers);

        await sendLog(
          interaction.guild,
          '🗑️ Accès Bot Retiré',
          `Par <@${interaction.user.id}> → <@${targetUser.id}>`,
          WARN_COLOR
        );

        return interaction.reply({
          content: `🗑️ Accès retiré pour <@${targetUser.id}>.`,
          ephemeral: true
        });
      }

      if (sub === 'list') {
        const ids = Array.from(authorizedUsers.keys());
        const desc = ids.length > 0
          ? ids.map(id => `▸ <@${id}> (\`${id}\`)`).join('\n')
          : 'Aucun membre ajouté manuellement (les administrateurs du serveur ont toujours accès).';

        const listEmbed = new EmbedBuilder()
          .setColor(THEME_COLOR)
          .setAuthor({ name: `${BRAND_NAME} • ${BOT_NAME}` })
          .setTitle('🛡️ Membres Autorisés')
          .setDescription(desc)
          .setTimestamp();

        return interaction.reply({ embeds: [listEmbed], ephemeral: true });
      }
    }

    if (interaction.commandName === 'key') {
      const sub = interaction.options.getSubcommand();

      if (sub === 'generate') {
        if (!canGenerateKeys(interaction)) {
          return interaction.reply({
            content: 'Tu n’as pas la permission de générer des accès.',
            ephemeral: true
          });
        }

        const targetUser = interaction.options.getUser('utilisateur');
        const username = interaction.options.getString('nom').trim();
        const password = interaction.options.getString('motdepasse');
        const duration = interaction.options.getString('duree').trim();
        const roleType = interaction.options.getString('type') || 'client';
        const key = `BNS-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

        const entry = {
          key,
          userId: targetUser.id,
          username,
          password,
          duration,
          roleType,
          used: false,
          banned: false,
          banReason: null,
          redeemedBy: null,
          redeemedAt: null,
          assignedBy: interaction.user.id,
          assignedAt: Date.now(),
          createdBy: interaction.user.id,
          createdAt: Date.now()
        };

        keysStore.set(key, entry);
        saveJsonMap(KEYS_FILE, keysStore);

        let dmSent = false;
        try {
          await targetUser.send({
            embeds: [
              buildKeyCredentialsEmbed(
                entry,
                '🔐 Nouvel accès créé',
                `Voici tes informations d’accès **${BRAND_NAME}** :`
              )
            ]
          });
          dmSent = true;
        } catch (err) {
          dmSent = false;
        }

        await sendLog(
          interaction.guild,
          '🔑 Clé Générée',
          `Clé \`${key}\` (**${roleType}**, \`${duration}\`) créée par <@${interaction.user.id}> pour <@${targetUser.id}> (\`${username}\`).`,
          SUCCESS_COLOR
        );

        const staffEmbed = new EmbedBuilder()
          .setColor(dmSent ? SUCCESS_COLOR : WARN_COLOR)
          .setAuthor({ name: `${BRAND_NAME} • ${BOT_NAME}` })
          .setTitle(dmSent ? '✅ Accès généré et envoyé en MP' : '⚠️ Accès généré (MP fermés)')
          .addFields(
            { name: '👤 Membre', value: `<@${targetUser.id}>`, inline: true },
            { name: '🏷️ Type', value: `\`${roleType}\``, inline: true },
            { name: '⏳ Durée', value: `\`${duration}\``, inline: true },
            { name: '🎟️ Clé', value: `\`${key}\``, inline: true },
            { name: '🔑 Identifiant', value: `\`${username}\``, inline: true },
            { name: '🔒 Mot de passe', value: `\`${password}\``, inline: true }
          )
          .setFooter({
            text: dmSent
              ? 'Message privé transmis au membre'
              : 'Transmets ces informations manuellement au membre'
          })
          .setTimestamp();

        return interaction.reply({ embeds: [staffEmbed], ephemeral: true });
      }

      if (sub === 'assign') {
        if (!canGenerateKeys(interaction)) {
          return interaction.reply({
            content: 'Tu n’as pas la permission d’assigner des clés.',
            ephemeral: true
          });
        }

        const code = interaction.options.getString('cle').trim().toUpperCase();
        const targetUser = interaction.options.getUser('utilisateur');
        const entry = keysStore.get(code);

        if (!entry) {
          return interaction.reply({ content: 'Clé introuvable.', ephemeral: true });
        }
        if (entry.banned) {
          return interaction.reply({
            content: `⛔ Impossible d’assigner \`${code}\` : la clé est bannie.`,
            ephemeral: true
          });
        }

        const previousUserId = entry.userId;
        const previousRedeemerId = entry.redeemedBy;

        if (previousRedeemerId && previousRedeemerId !== targetUser.id) {
          await syncAccessRole(interaction.guild, previousRedeemerId, entry.roleType, false);
        }

        entry.userId = targetUser.id;
        entry.assignedBy = interaction.user.id;
        entry.assignedAt = Date.now();
        entry.used = false;
        entry.redeemedBy = null;
        entry.redeemedAt = null;
        saveJsonMap(KEYS_FILE, keysStore);

        let dmSent = false;
        try {
          await targetUser.send({
            embeds: [
              buildKeyCredentialsEmbed(
                entry,
                '📌 Clé assignée',
                `Un accès **${BRAND_NAME}** t’a été assigné :`
              )
            ]
          });
          dmSent = true;
        } catch (err) {
          dmSent = false;
        }

        await sendLog(
          interaction.guild,
          '📌 Clé Assignée',
          `Clé \`${code}\` assignée à <@${targetUser.id}> par <@${interaction.user.id}>.`
        );

        return interaction.reply({
          content:
            `✅ Clé \`${code}\` assignée à <@${targetUser.id}>` +
            (previousUserId && previousUserId !== targetUser.id ? ` (ancien : <@${previousUserId}>)` : '') +
            ` • MP : ${dmSent ? 'Envoyé ✅' : 'Fermés ⚠️'}`,
          ephemeral: true
        });
      }

      if (sub === 'redeem') {
        const code = interaction.options.getString('cle').trim().toUpperCase();
        const entry = keysStore.get(code);

        if (!entry) {
          return interaction.reply({ content: 'Clé invalide.', ephemeral: true });
        }
        if (entry.banned) {
          return interaction.reply({
            content: `⛔ Cette clé est bannie${entry.banReason ? ` (${entry.banReason})` : ''}.`,
            ephemeral: true
          });
        }
        if (entry.userId && entry.userId !== interaction.user.id) {
          return interaction.reply({
            content: 'Cette clé est assignée à un autre membre.',
            ephemeral: true
          });
        }
        if (entry.used) {
          return interaction.reply({ content: 'Cette clé a déjà été activée.', ephemeral: true });
        }

        entry.used = true;
        entry.redeemedBy = interaction.user.id;
        entry.redeemedAt = Date.now();
        saveJsonMap(KEYS_FILE, keysStore);

        await syncAccessRole(interaction.guild, interaction.user.id, entry.roleType, true);
        const targetRoleName = entry.roleType === 'revendeur' ? 'revendeur' : 'client';
        const role = findRoleByName(interaction.guild, targetRoleName);

        await sendLog(
          interaction.guild,
          '✅ Clé Activée',
          `Clé \`${code}\` activée par <@${interaction.user.id}> (${role ? role.name : targetRoleName} • \`${entry.duration}\`).`,
          SUCCESS_COLOR
        );

        const redeemEmbed = new EmbedBuilder()
          .setColor(SUCCESS_COLOR)
          .setAuthor({ name: `${BRAND_NAME} • ${BOT_NAME}` })
          .setTitle('✅ Clé Activée avec Succès')
          .addFields(
            { name: '🎟️ Clé', value: `\`${code}\``, inline: true },
            { name: '👤 Identifiant', value: `\`${entry.username}\``, inline: true },
            { name: '⏳ Durée', value: `\`${entry.duration}\``, inline: true },
            { name: '🎭 Rôle', value: `**${role ? role.name : targetRoleName}**`, inline: false }
          )
          .setTimestamp();

        return interaction.reply({ embeds: [redeemEmbed], ephemeral: true });
      }

      if (sub === 'ban') {
        if (!hasBotAccess(interaction)) {
          return interaction.reply({
            content: 'Tu n’as pas l’accès requis pour bannir une clé.',
            ephemeral: true
          });
        }

        const code = interaction.options.getString('cle').trim().toUpperCase();
        const reason = interaction.options.getString('raison')?.trim() || 'Non précisée';
        const entry = keysStore.get(code);

        if (!entry) {
          return interaction.reply({ content: 'Clé introuvable.', ephemeral: true });
        }

        entry.banned = true;
        entry.banReason = reason;
        entry.bannedBy = interaction.user.id;
        entry.bannedAt = Date.now();
        saveJsonMap(KEYS_FILE, keysStore);

        if (entry.redeemedBy) {
          await syncAccessRole(interaction.guild, entry.redeemedBy, entry.roleType, false);
        }

        await sendLog(
          interaction.guild,
          '⛔ Clé Bannie',
          `Clé \`${code}\` bannie par <@${interaction.user.id}> — Raison : ${reason}`,
          DANGER_COLOR
        );

        return interaction.reply({
          content: `⛔ Clé \`${code}\` bannie (\`${entry.username}\`) • Raison : ${reason}`,
          ephemeral: true
        });
      }

      if (sub === 'unban') {
        if (!hasBotAccess(interaction)) {
          return interaction.reply({
            content: 'Tu n’as pas l’accès requis pour débannir une clé.',
            ephemeral: true
          });
        }

        const code = interaction.options.getString('cle').trim().toUpperCase();
        const entry = keysStore.get(code);

        if (!entry) {
          return interaction.reply({ content: 'Clé introuvable.', ephemeral: true });
        }

        entry.banned = false;
        entry.banReason = null;
        saveJsonMap(KEYS_FILE, keysStore);

        await sendLog(
          interaction.guild,
          '🔓 Clé Débannie',
          `Clé \`${code}\` débannie par <@${interaction.user.id}>.`,
          SUCCESS_COLOR
        );

        return interaction.reply({
          content: `✅ Clé \`${code}\` débannie.`,
          ephemeral: true
        });
      }

      if (sub === 'revoke') {
        if (!hasBotAccess(interaction)) {
          return interaction.reply({
            content: 'Tu n’as pas l’accès requis pour supprimer une clé.',
            ephemeral: true
          });
        }

        const code = interaction.options.getString('cle').trim().toUpperCase();
        const entry = keysStore.get(code);

        if (!entry) {
          return interaction.reply({ content: 'Clé introuvable.', ephemeral: true });
        }

        if (entry.redeemedBy) {
          await syncAccessRole(interaction.guild, entry.redeemedBy, entry.roleType, false);
        }

        keysStore.delete(code);
        saveJsonMap(KEYS_FILE, keysStore);

        await sendLog(
          interaction.guild,
          '🗑️ Clé Révoquée',
          `Clé \`${code}\` (\`${entry.username}\`) supprimée par <@${interaction.user.id}>.`,
          DANGER_COLOR
        );

        return interaction.reply({
          content: `🗑️ Clé \`${code}\` supprimée.`,
          ephemeral: true
        });
      }

      if (sub === 'info') {
        if (!hasBotAccess(interaction)) {
          return interaction.reply({
            content: 'Tu n’as pas l’accès requis pour consulter les clés.',
            ephemeral: true
          });
        }

        const code = interaction.options.getString('cle').trim().toUpperCase();
        const entry = keysStore.get(code);

        if (!entry) {
          return interaction.reply({ content: 'Clé introuvable.', ephemeral: true });
        }

        const statusLabel = entry.banned ? '⛔ Bannie' : entry.used ? '🟢 Utilisée' : '🟡 Disponible';

        const infoEmbed = new EmbedBuilder()
          .setColor(entry.banned ? DANGER_COLOR : THEME_COLOR)
          .setAuthor({ name: `${BRAND_NAME} • ${BOT_NAME}` })
          .setTitle(`🔍 Détails • ${entry.key}`)
          .addFields(
            { name: 'Statut', value: statusLabel, inline: true },
            { name: 'Type', value: `\`${entry.roleType}\``, inline: true },
            { name: 'Durée', value: `\`${entry.duration}\``, inline: true },
            { name: 'Identifiant', value: `\`${entry.username}\``, inline: true },
            { name: 'Assignée à', value: entry.userId ? `<@${entry.userId}>` : 'Personne', inline: true },
            { name: 'Activée par', value: entry.redeemedBy ? `<@${entry.redeemedBy}>` : 'Personne', inline: true },
            ...(entry.banned ? [{ name: 'Raison du ban', value: entry.banReason || 'Non précisée', inline: false }] : [])
          )
          .setTimestamp();

        return interaction.reply({ embeds: [infoEmbed], ephemeral: true });
      }

      if (sub === 'list') {
        if (!hasBotAccess(interaction)) {
          return interaction.reply({
            content: 'Tu n’as pas l’accès requis pour lister les clés.',
            ephemeral: true
          });
        }

        const statusFilter = interaction.options.getString('statut') || 'all';
        const userFilter = interaction.options.getUser('utilisateur');

        let entries = Array.from(keysStore.values());

        if (statusFilter === 'banned') {
          entries = entries.filter(e => e.banned);
        } else if (statusFilter === 'used') {
          entries = entries.filter(e => !e.banned && e.used);
        } else if (statusFilter === 'available') {
          entries = entries.filter(e => !e.banned && !e.used);
        }

        if (userFilter) {
          entries = entries.filter(
            e => e.userId === userFilter.id || e.redeemedBy === userFilter.id
          );
        }

        if (entries.length === 0) {
          return interaction.reply({
            content: 'Aucune clé trouvée avec ce filtre.',
            ephemeral: true
          });
        }

        const lines = entries.slice(0, 20).map(e => {
          const badge = e.banned ? '⛔' : e.used ? '🟢' : '🟡';
          const target = e.userId ? `<@${e.userId}>` : 'Non assignée';
          return `${badge} \`${e.key}\` • **${e.roleType}** • \`${e.duration}\` • \`${e.username}\` → ${target}`;
        });

        const listEmbed = new EmbedBuilder()
          .setColor(THEME_COLOR)
          .setAuthor({ name: `${BRAND_NAME} • ${BOT_NAME}` })
          .setTitle('📋 Liste des Clés')
          .setDescription(lines.join('\n'))
          .setFooter({
            text: entries.length > 20
              ? `Affichage de 20 sur ${entries.length} clés`
              : `Total : ${entries.length} clé(s)`
          })
          .setTimestamp();

        return interaction.reply({ embeds: [listEmbed], ephemeral: true });
      }
    }
  } catch (err) {
    console.error('Erreur interactionCreate :', err);
    const errorContent = 'Une erreur est survenue lors de l’exécution de la commande.';
    if (interaction.replied || interaction.deferred) {
      await interaction.followUp({ content: errorContent, ephemeral: true }).catch(() => {});
    } else {
      await interaction.reply({ content: errorContent, ephemeral: true }).catch(() => {});
    }
  }
});

client.login(TOKEN);
