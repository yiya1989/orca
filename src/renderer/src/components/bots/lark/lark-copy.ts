import type { Translate } from '@/i18n/use-translate'

export function feishuError(code: string, t: Translate): string {
  switch (code) {
    case 'permission_check_unavailable':
      return t(
        'bots.feishu.perm.checkFailed',
        'Could not verify permissions. Check the app in the developer console or try again.'
      )
    case 'permission_bundle_changed':
      return t(
        'bots.feishu.perm.bundleChanged',
        'The pending permission bundle changed. Check it again before applying.'
      )
    case 'permission_apply_unavailable':
      return t(
        'bots.feishu.perm.applyFailed',
        'Could not confirm the request. Check the developer console before retrying.'
      )
    case 'app_already_bound':
      return t('bots.feishu.boundError', 'This app is already bound on this computer.')
    case 'bot_identity_unavailable':
    case 'bot_identity_mismatch':
      return t(
        'bots.feishu.identityError',
        'Could not verify the bot. Check the app credentials, region, and bot capability.'
      )
    case 'event_connection_failed':
      return t(
        'bots.feishu.eventError',
        'The event connection failed. Check long connection setup and network access.'
      )
    case 'collaborators_unavailable':
      return t(
        'bots.feishu.collaboratorsError',
        'Could not read the app owner and administrators. Enable Manage app’s own resources and publish the app.'
      )
    case 'collaborator_owner_changed':
      return t(
        'bots.feishu.ownerChangedError',
        'The app owner differs from this connection’s approval owner. Orca kept the saved access and group approvals.'
      )
    case 'config_changed_on_disk':
      return t(
        'bots.feishu.diskError',
        'The configuration file changed outside Orca. Restart the bot’s host to reload it.'
      )
    case 'group_not_enabled':
      return t('bots.feishu.groupNotEnabled', 'This group is no longer enabled.')
    case 'request_no_longer_pending':
      return t('bots.feishu.requestError', 'The request was already handled or has expired.')
    default:
      return t(
        'bots.feishu.configurationError',
        'Could not update or read Feishu on the bot’s computer.'
      )
  }
}
