export const IS_IOS_PACKAGE: boolean = false;
export type IosOmittedFeature =
  | 'postOffice' | 'signalPoetry' | 'neteaseMusic' | 'xiaohongshu' | 'weibo'
  | 'beautySubmission' | 'tipping' | 'builtInStoryPreset' | 'homeIconEditor' | 'customApps';
export const packageHas = (_feature: IosOmittedFeature): boolean => true;
