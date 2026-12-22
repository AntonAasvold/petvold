/** Labels for codes the API returns, in the current language. */
import { msg } from '@lit/localize';

export function claimStatusLabel(s: string): string {
  switch (s) {
    case 'awaiting-decision':
      return msg('Awaiting decision', { id: 'claims.status.awaiting-decision' });
    case 'awaiting-approval':
      return msg('Awaiting approval', { id: 'claims.status.awaiting-approval' });
    case 'awaiting-information':
      return msg('Awaiting information', { id: 'claims.status.awaiting-information' });
    case 'review-requested':
      return msg('Review requested', { id: 'claims.status.review-requested' });
    case 'decided':
      return msg('Decided', { id: 'claims.status.decided' });
    case 'withdrawn':
      return msg('Withdrawn', { id: 'claims.status.withdrawn' });
    case 'dismissed':
      return msg('Dismissed', { id: 'claims.status.dismissed' });
    default:
      return s;
  }
}

export function dismissalLabel(c: string): string {
  switch (c) {
    case 'duplicate':
      return msg('Duplicate of another claim', { id: 'close.duplicate' });
    case 'registered-in-error':
      return msg('Registered in error', { id: 'close.inError' });
    case 'not-a-claim':
      return msg('Not a claim', { id: 'close.notAClaim' });
    default:
      return c;
  }
}

export function statusVariant(s: string): 'brand' | 'success' | 'warning' | 'danger' | 'neutral' {
  return s === 'decided' ? 'success' : s === 'awaiting-approval' ? 'warning' : s === 'review-requested' ? 'danger' : s === 'withdrawn' || s === 'dismissed' ? 'neutral' : 'brand';
}

export function outcomeLabel(o: string): string {
  switch (o) {
    case 'approved':
      return msg('Approved', { id: 'outcome.approved' });
    case 'partial':
      return msg('Partly approved', { id: 'outcome.partial' });
    case 'rejected':
      return msg('Rejected', { id: 'outcome.rejected' });
    default:
      return o;
  }
}

export function ruleStatusLabel(s: string): string {
  switch (s) {
    case 'pass':
      return msg('Pass', { id: 'result.pass' });
    case 'fail':
      return msg('Fail', { id: 'result.fail' });
    case 'review':
      return msg('Review', { id: 'result.review' });
    case 'info':
      return msg('Info', { id: 'result.info' });
    default:
      return s;
  }
}

export function channelLabel(c: string): string {
  if (c === 'import') return msg('Imported', { id: 'claims.channel.import' });
  return c === 'clinic_direct' ? msg('Clinic', { id: 'claims.channel.clinic_direct' }) : msg('Customer', { id: 'claims.channel.customer' });
}

export function deviationLabel(c: string): string {
  switch (c) {
    case 'pre_existing_condition':
      return msg('Condition before the policy', { id: 'deviation.pre_existing_condition' });
    case 'not_covered':
      return msg('Not covered', { id: 'deviation.not_covered' });
    case 'insufficient_documentation':
      return msg('Insufficient documentation', { id: 'deviation.insufficient_documentation' });
    case 'incorrect_invoice':
      return msg('Incorrect invoice', { id: 'deviation.incorrect_invoice' });
    case 'other':
      return msg('Other', { id: 'deviation.other' });
    default:
      return c;
  }
}

/** The texts for what stops a decision (decide.ts). */
export function informationItemLabel(i: string): string {
  switch (i) {
    case 'itemised-invoice':
      return msg('Specified invoice', { id: 'info.item.itemised-invoice' });
    case 'medical-record':
      return msg('Medical record', { id: 'info.item.medical-record' });
    case 'referral':
      return msg('Referral', { id: 'info.item.referral' });
    case 'other':
      return msg('Other', { id: 'info.item.other' });
    default:
      return i;
  }
}

export function attachmentKindLabel(k: string): string {
  switch (k) {
    case 'invoice':
      return msg('Invoice', { id: 'register.invoice' });
    case 'medical-record':
      return msg('Medical record', { id: 'info.item.medical-record' });
    case 'referral':
      return msg('Referral', { id: 'info.item.referral' });
    case 'photo':
      return msg('Photo', { id: 'attachment.photo' });
    case 'other':
      return msg('Other', { id: 'info.item.other' });
    default:
      return k;
  }
}

export function correctionFieldLabel(f: string): string {
  switch (f) {
    case 'channel':
      return msg('Channel', { id: 'claims.col.channel' });
    case 'treatmentFrom':
      return msg('First day of treatment', { id: 'register.from' });
    case 'treatmentTo':
      return msg('Last day of treatment', { id: 'register.to' });
    case 'diagnosisCode':
      return msg('Diagnosis', { id: 'claims.col.diagnosis' });
    case 'lines':
      return msg('Invoice', { id: 'register.invoice' });
    default:
      return f;
  }
}

export function recipientLabel(r: string): string {
  return r === 'clinic' ? msg('The clinic', { id: 'info.recipient.clinic' }) : r === 'customer' ? msg('The customer', { id: 'info.recipient.customer' }) : r;
}

export function problemLabel(problem: string): string {
  // A problem about one factor or rule carries its code after a |.
  const [id, about] = problem.split('|') as [string, string | undefined];
  const text = problemText(id);
  return about ? `${about}: ${text}` : text;
}

function problemText(id: string): string {
  switch (id) {
    case 'tariff2.badBase':
      return msg('Choose one or two facts for the base premium, and write one line per value with the premium last.', { id: 'tariff2.badBase' });
    case 'tariff2.badZones':
      return msg('Write the zones as postal code prefix = zone, the prefix in digits, and give the zone of other postal codes.', { id: 'tariff2.badZones' });
    case 'tariff2.badDerived':
      return msg('The grouping needs a code, a fact and a table that fits its kind.', { id: 'tariff2.badDerived' });
    case 'tariff2.badFactor':
      return msg('The factor needs a code, a fact and a table that fits its kind, with factors above 0.', { id: 'tariff2.badFactor' });
    case 'tariff2.sameCode':
      return msg('Two items have the same code.', { id: 'tariff2.sameCode' });
    case 'terms2.badRule':
      return msg('The rule needs a code, a discount, and dates in order if it has any.', { id: 'terms2.badRule' });
    case 'price.badCondition':
      return msg('Each condition needs a fact and a value of its type: for is one of, values separated by commas; for is between, two.', { id: 'price.badCondition' });
    case 'priceField.badValue':
      return msg('A price field has a value it cannot have: check the number against its range.', { id: 'priceField.badValue' });
    case 'offer.needName':
      return msg('Give the name of the person the offer is for.', { id: 'offer.needName' });
    case 'offer.needEmail':
      return msg('Give an email address the offer can be sent to.', { id: 'offer.needEmail' });
    case 'offer.needRequestedVia':
      return msg('Say how the person asked for the offer.', { id: 'offer.needRequestedVia' });
    case 'offer.needCustomer':
      return msg('Choose the customer the offer is for.', { id: 'offer.needCustomer' });
    case 'product.badMarket':
      return msg('The market is two capital letters, e.g. SE.', { id: 'product.badMarket' });
    case 'product.badCurrency':
      return msg('The currency is three capital letters, e.g. SEK.', { id: 'product.badCurrency' });
    case 'product.needSpecies':
      return msg('Choose at least one species.', { id: 'product.needSpecies' });
    case 'product.needName':
      return msg('Give the product a name.', { id: 'product.needName' });
    case 'product.needRuleSeries':
      return msg('Give the claims rules series, e.g. SE-HUND-VV.', { id: 'product.needRuleSeries' });
    case 'product.priceTermsNeedTariff':
      return msg('Price terms need a tariff series.', { id: 'product.priceTermsNeedTariff' });
    case 'product.badLimits':
      return msg('Give the annual limits as amounts, separated by semicolons.', { id: 'product.badLimits' });
    case 'product.badDefaultLimit':
      return msg('The default annual limit must be one of the annual limits.', { id: 'product.badDefaultLimit' });
    case 'product.needDeductible':
      return msg('Add at least one deductible.', { id: 'product.needDeductible' });
    case 'product.badDeductible':
      return msg('Each deductible needs a code in small letters, a name, a fixed amount and a variable per cent.', { id: 'product.badDeductible' });
    case 'product.needPeriodDays':
      return msg('A deductible per period needs the length of the period.', { id: 'product.needPeriodDays' });
    case 'product.duplicateDeductible':
      return msg('Two deductibles have the same code.', { id: 'product.duplicateDeductible' });
    case 'product.badDefaultDeductible':
      return msg('Choose the default deductible.', { id: 'product.badDefaultDeductible' });
    case 'product.badWaiting':
      return msg('The waiting period is a number of days.', { id: 'product.badWaiting' });
    case 'tariff.badLifeRates':
      return msg('Give the life rates as species; from age; per cent, starting at 0 years for each species.', { id: 'tariff.badLifeRates' });
    case 'product.badLifeSums':
      return msg('Give the life sums as amounts, separated by semicolons.', { id: 'product.badLifeSums' });
    case 'product.badLifeAges':
      return msg('Life cover ends at a higher age than the oldest age to add it, both in whole years.', { id: 'product.badLifeAges' });
    case 'product.badLifeBreeds':
      return msg('Give other end ages as breed code: age, separated by semicolons.', { id: 'product.badLifeBreeds' });
    case 'product.badLifeValue':
      return msg('The share by age starts at 0 years, the ages rise and the share never rises.', { id: 'product.badLifeValue' });
    case 'product.badSetting':
      return msg('The policy settings are whole numbers.', { id: 'product.badSetting' });
    case 'tariff.badBase':
      return msg('Write the base premiums one per line as species; annual limit; premium.', { id: 'tariff.badBase' });
    case 'tariff.badAgeBands':
      return msg('Write the ages one per line as species; from age in years; factor.', { id: 'tariff.badAgeBands' });
    case 'tariff.needAgeZero':
      return msg('Each species with a base premium needs an age from 0 years.', { id: 'tariff.needAgeZero' });
    case 'tariff.badBreedGroups':
      return msg('Write the breed groups as breed = group and the factors as group = factor, each once.', { id: 'tariff.badBreedGroups' });
    case 'tariff.groupWithoutFactor':
      return msg('Every breed group, also the one for other breeds, needs a factor.', { id: 'tariff.groupWithoutFactor' });
    case 'tariff.badDeductibleFactors':
      return msg('Give a factor for at least one deductible, as code = factor.', { id: 'tariff.badDeductibleFactors' });
    case 'tariff.badZones':
      return msg('Write the zones as postal code prefix = zone, the prefix in digits, and the factors as zone = factor.', { id: 'tariff.badZones' });
    case 'tariff.zoneWithoutFactor':
      return msg('Every zone, also the one for other postal codes, needs a factor.', { id: 'tariff.zoneWithoutFactor' });
    case 'tariff.badMinimum':
      return msg('Give the lowest premium a year.', { id: 'tariff.badMinimum' });
    case 'tariff.badRoundTo':
      return msg('Give what the price is rounded to, more than zero.', { id: 'tariff.badRoundTo' });
    case 'terms.badGroupDiscounts':
      return msg('Write the group discounts one per line as litter, household or any; from the nth animal; per cent.', { id: 'terms.badGroupDiscounts' });
    case 'terms.badCampaigns':
      return msg('Write the campaigns one per line as CODE; from; to; per cent; new or all. Each code once, the end after the start.', { id: 'terms.badCampaigns' });
    case 'terms.badMax':
      return msg('Give the largest discount in all, 0 to 100 per cent.', { id: 'terms.badMax' });
    case 'uwform.badAgeLimits':
      return msg('Write the age limits one per line as species; youngest in days; oldest in years, each species once.', { id: 'uwform.badAgeLimits' });
    case 'uwform.badQuestion':
      return msg('Each question needs an id in small letters, digits and dashes, and its text in at least one language.', { id: 'uwform.badQuestion' });
    case 'uwform.duplicateQuestion':
      return msg('Two questions have the same id.', { id: 'uwform.duplicateQuestion' });
    case 'uwform.badAnswerRule':
      return msg('Each rule needs one of the questions and a reason code in small letters, digits and dashes.', { id: 'uwform.badAnswerRule' });
    case 'uwform.onlyForNeedsDiagnoses':
      return msg('Only a question answered with diagnoses can limit a rule to some of them.', { id: 'uwform.onlyForNeedsDiagnoses' });
    case 'uwform.badRider':
      return msg('A rider needs a description, and for a yes-or-no question the excluded diagnoses.', { id: 'uwform.badRider' });
    case 'uwform.badBreedRules':
      return msg('Write the breeds one per line as breed; refer or decline; reason code, each breed once.', { id: 'uwform.badBreedRules' });
    case 'rules.badGroups':
      return msg('Write the diagnosis groups one per line as code = group, each code once.', { id: 'rules.badGroups' });
    case 'rules.badAutoSettle':
      return msg('Give the amount settled automatically.', { id: 'rules.badAutoSettle' });
    case 'rules.badInformationDays':
      return msg('Give both days for requests for information, 1 to 365, or neither.', { id: 'rules.badInformationDays' });
    case 'policy.startTooFar':
      return msg('The start date is further ahead than the product allows.', { id: 'policy.startTooFar' });
    case 'document.needFile':
      return msg('Choose a file.', { id: 'document.needFile' });
    case 'document.badType':
      return msg('The file is a PDF, JPEG, PNG or HEIC.', { id: 'document.badType' });
    case 'document.tooLarge':
      return msg('The file is larger than 25 MB.', { id: 'document.tooLarge' });
    case 'document.empty':
      return msg('The file is empty.', { id: 'document.empty' });
    case 'attachment.badUrl':
      return msg('Give the address in the archive: https://… or urn:…', { id: 'attachment.badUrl' });
    case 'attachment.badSha':
      return msg('The checksum is 64 hex digits (sha256).', { id: 'attachment.badSha' });
    case 'attachment.badMediaType':
      return msg('The media type is e.g. application/pdf.', { id: 'attachment.badMediaType' });
    case 'attachment.badSize':
      return msg('The size is a number of bytes.', { id: 'attachment.badSize' });
    case 'info.needItems':
      return msg('Choose what is missing.', { id: 'info.needItems' });
    case 'info.needNote':
      return msg('Say what is missing.', { id: 'info.needNote' });
    case 'info.dueAfterToday':
      return msg('The due date is after today.', { id: 'info.dueAfterToday' });
    case 'decide.noOverride':
      return msg('You may not decide against the proposal (claims:override).', { id: 'decide.noOverride' });
    case 'decide.needCode':
      return msg('Choose a reason code.', { id: 'decide.needCode' });
    case 'close.needCode':
      return msg('Choose why the claim is dismissed.', { id: 'close.needCode' });
    case 'close.needDuplicate':
      return msg('Give the id of the claim it duplicates, e.g. clm_048213.', { id: 'close.needDuplicate' });
    case 'close.notItself':
      return msg('A claim cannot duplicate itself.', { id: 'close.notItself' });
    case 'decide.needReason':
      return msg('Write a reason.', { id: 'decide.needReason' });
    case 'sales.badFact':
      return msg('A fact for the price is not a valid value.', { id: 'sales.badFact' });
    case 'sales.needCustomer':
      return msg('Find the customer or register them.', { id: 'sales.needCustomer' });
    case 'sales.holderBlocked':
      return msg('The customer is restricted, anonymized or ended, and cannot take a policy.', { id: 'sales.holderBlocked' });
    case 'sales.needAnimal':
      return msg('Choose the animal or register it.', { id: 'sales.needAnimal' });
    case 'sales.speciesNotSold':
      return msg('The product is not sold for this species. Go back to the price and choose another.', { id: 'sales.speciesNotSold' });
    case 'sales.insured':
      return msg('The animal is insured already on the start date. Go back to the price and choose a later start date.', { id: 'sales.insured' });
    case 'sales.needInterval':
      return msg('Choose how often the customer pays.', { id: 'sales.needInterval' });
    case 'policy.needAnimal':
      return msg('Give the animal as an animal id, e.g. ani_doris.', { id: 'policy.needAnimal' });
    case 'policy.needHolder':
      return msg('Give the policyholder as a party id, e.g. pty_owner002.', { id: 'policy.needHolder' });
    case 'policy.needProduct':
      return msg('Choose a product version.', { id: 'policy.needProduct' });
    case 'policy.needStart':
      return msg('Give the start date.', { id: 'policy.needStart' });
    case 'policy.needPremium':
      return msg('Give the premium as an amount, e.g. 3600.', { id: 'policy.needPremium' });
    case 'policy.needChannel':
      return msg('Give where the customer accepted.', { id: 'policy.needChannel' });
    case 'policy.badAcceptedAt':
      return msg('Give when the customer accepted. It cannot be in the future.', { id: 'policy.badAcceptedAt' });
    case 'policy.needDocuments':
      return msg('Tick that the customer was shown the terms and the pre-contract information.', { id: 'policy.needDocuments' });
    case 'erasure.needRestriction':
      return msg('Give the day the restriction lasts until, after today.', { id: 'erasure.needRestriction' });
    case 'group.needLitter':
      return msg('Give the litter as a litter id, e.g. lit_1.', { id: 'group.needLitter' });
    case 'group.needPolicy':
      return msg('Give the policy as a policy id, e.g. pol_bella.', { id: 'group.needPolicy' });
    case 'policy.needAnswers':
      return msg('Answer every health question.', { id: 'policy.needAnswers' });
    case 'policy.needDiagnoses':
      return msg('Give the diagnoses the customer declared.', { id: 'policy.needDiagnoses' });
    case 'policy.needCancelReason':
      return msg('Choose the reason for the cancellation.', { id: 'policy.needCancelReason' });
    case 'policy.futureReceived':
      return msg('The notice cannot have been received in the future.', { id: 'policy.futureReceived' });
    case 'policy.needEffective':
      return msg('Give the day the need ceased.', { id: 'policy.needEffective' });
    case 'policy.needNote':
      return msg('Write a note.', { id: 'policy.needNote' });
    case 'policy.changeFrom':
      return msg('The change applies from today or later.', { id: 'policy.changeFrom' });
    case 'animal.needSpecies':
      return msg('Choose the species.', { id: 'animal.needSpecies' });
    case 'animal.needSex':
      return msg('Choose the sex.', { id: 'animal.needSex' });
    case 'animal.needName':
      return msg("Give the animal's name.", { id: 'animal.needName' });
    case 'animal.needBirthDate':
      return msg('Give the date of birth.', { id: 'animal.needBirthDate' });
    case 'animal.futureBirth':
      return msg('The date of birth cannot be in the future.', { id: 'animal.futureBirth' });
    case 'animal.badChip':
      return msg('A microchip is 15 digits.', { id: 'animal.badChip' });
    case 'animal.needOwner':
      return msg('Give the owner as a party id, e.g. pty_owner001.', { id: 'animal.needOwner' });
    case 'animal.needOwnerFrom':
      return msg('Give the day the owner owns it from.', { id: 'animal.needOwnerFrom' });
    case 'animal.badDeath':
      return msg('The date of death is between the birth and today.', { id: 'animal.badDeath' });
    case 'animal.sameOwner':
      return msg('That party already owns the animal.', { id: 'animal.sameOwner' });
    case 'animal.transferBefore':
      return msg('The new owner must start after the current one did.', { id: 'animal.transferBefore' });
    case 'animal.needBreeder':
      return msg('Give the breeder as a party id.', { id: 'animal.needBreeder' });
    case 'animal.badParent':
      return msg('A parent is an animal id, e.g. ani_bella.', { id: 'animal.badParent' });
    case 'animal.litterSize':
      return msg('A litter has 1–24 animals.', { id: 'animal.litterSize' });
    case 'animal.litterAnimal':
      return msg('Each animal in the litter needs a name and a sex.', { id: 'animal.litterAnimal' });
    case 'party.needName':
      return msg('Give the given name and the family name.', { id: 'party.needName' });
    case 'party.needOrgName':
      return msg("Give the organization's name.", { id: 'party.needOrgName' });
    case 'party.badEmail':
      return msg('The email does not look like an email address.', { id: 'party.badEmail' });
    case 'party.badPhone':
      return msg('Give the phone in international format, e.g. +46701234567.', { id: 'party.badPhone' });
    case 'party.partAddress':
      return msg('Give the whole address: street, postal code and city.', { id: 'party.partAddress' });
    case 'party.badLanguage':
      return msg('The language is two small letters, e.g. sv.', { id: 'party.badLanguage' });
    case 'jobs.badTime':
      return msg('Give the time as HH:MM, e.g. 02:30.', { id: 'jobs.badTime' });
    case 'register.needPolicy':
      return msg('Fetch the policy first.', { id: 'register.needPolicy' });
    case 'register.needDeathDate':
      return msg('Give the day the animal died.', { id: 'register.needDeathDate' });
    case 'policy.lifeTooOld':
      return msg('The animal is older than the product allows for life cover.', { id: 'policy.lifeTooOld' });
    case 'register.needDates':
      return msg('Give the first and last day of treatment.', { id: 'register.needDates' });
    case 'register.datesOrder':
      return msg('The last day of treatment is before the first.', { id: 'register.datesOrder' });
    case 'register.future':
      return msg('The treatment cannot start in the future.', { id: 'register.future' });
    case 'register.needDiagnosis':
      return msg('Give a diagnosis code.', { id: 'register.needDiagnosis' });
    case 'register.needLine':
      return msg('Add at least one invoice line.', { id: 'register.needLine' });
    case 'register.badLine':
      return msg('Each line needs a description and an amount; VAT cannot be more than the amount.', { id: 'register.badLine' });
    case 'application.needNote':
      return msg('Write the grounds for the decision.', { id: 'application.needNote' });
    case 'application.needReason':
      return msg('Give a reason code in lowercase, e.g. ongoing-symptoms.', { id: 'application.needReason' });
    case 'application.startInPast':
      return msg('The start date cannot be in the past.', { id: 'application.startInPast' });
    case 'settings.badMarket':
      return msg('A market is two capital letters, e.g. SE.', { id: 'settings.badMarket' });
    case 'settings.badYears':
      return msg('Years are whole numbers, 1-100.', { id: 'settings.badYears' });
    case 'settings.repeatedMarket':
      return msg('A market is listed twice.', { id: 'settings.repeatedMarket' });
    case 'settings.needReason':
      return msg('Give a reason for the change.', { id: 'settings.needReason' });
    case 'settings.badPromptly':
      return msg('Days are a whole number, 1-30.', { id: 'settings.badPromptly' });
    case 'settings.badAmount':
      return msg('Give the amount as a number, e.g. 25000.', { id: 'settings.badAmount' });
    case 'webhooks.needHttps':
      return msg('Give an address that uses https.', { id: 'webhooks.needHttps' });
    case 'webhooks.needTypes':
      return msg('Give event types, e.g. policy.* or claim.decided.', { id: 'webhooks.needTypes' });
    case 'webhooks.needMarkets':
      return msg('Give markets, e.g. SE, or *.', { id: 'webhooks.needMarkets' });
    default:
      return id;
  }
}

export function policyStatusLabel(s: string): string {
  return s === 'active' ? msg('Active', { id: 'policy.status.active' }) : msg('Ended', { id: 'policy.status.cancelled' });
}

export function proposalKindLabel(k: string): string {
  return k === 'transfer' ? msg('Transfer to a new owner', { id: 'proposal.kind.transfer' }) : msg('Ends: the animal died', { id: 'proposal.kind.cancel-death' });
}

export function transactionLabel(t: string): string {
  switch (t) {
    case 'issue':
      return msg('Issued', { id: 'tx.issue' });
    case 'cancel':
      return msg('Cancelled', { id: 'tx.cancel' });
    case 'reinstate':
      return msg('Reinstated', { id: 'tx.reinstate' });
    case 'renew':
      return msg('Renewed', { id: 'tx.renew' });
    case 'transfer':
      return msg('Transferred', { id: 'tx.transfer' });
    case 'change':
      return msg('Changed', { id: 'tx.change' });
    default:
      return t;
  }
}

export function applicationStatusLabel(s: string): string {
  switch (s) {
    case 'accepted':
      return msg('Accepted', { id: 'application.status.accepted' });
    case 'referred':
      return msg('Waits for a person', { id: 'application.status.referred' });
    case 'declined':
      return msg('Declined', { id: 'application.status.declined' });
    case 'withdrawn':
      return msg('Withdrawn', { id: 'application.status.withdrawn' });
    case 'expired':
      return msg('Expired', { id: 'application.status.expired' });
    default:
      return s;
  }
}

export function noticeTypeLabel(t: string): string {
  switch (t) {
    case 'policy-confirmation':
      return msg('Policy confirmation', { id: 'notice.type.policy-confirmation' });
    case 'renewal-notice':
      return msg('Renewal notice', { id: 'notice.type.renewal-notice' });
    case 'insurer-termination':
      return msg("The insurer's termination", { id: 'notice.type.insurer-termination' });
    case 'cancellation-confirmation':
      return msg('Cancellation confirmed', { id: 'notice.type.cancellation-confirmation' });
    case 'application-declined':
      return msg('Application declined', { id: 'notice.type.application-declined' });
    case 'transfer-offer':
      return msg('Offer to a new owner', { id: 'notice.type.transfer-offer' });
    case 'claim-decision':
      return msg('Claims decision', { id: 'notice.type.claim-decision' });
    case 'claim-information-request':
      return msg('Request for information', { id: 'notice.type.claim-information-request' });
    case 'claim-information-reminder':
      return msg('Reminder about information', { id: 'notice.type.claim-information-reminder' });
    case 'claim-information-expired':
      return msg('The information did not come in', { id: 'notice.type.claim-information-expired' });
    case 'invoice':
      return msg('Invoice', { id: 'notice.type.invoice' });
    case 'payment-reminder':
      return msg('Payment reminder', { id: 'notice.type.payment-reminder' });
    case 'credit-note':
      return msg('Credit note', { id: 'notice.type.credit-note' });
    case 'offer':
      return msg('Offer', { id: 'notice.type.offer' });
    default:
      return t;
  }
}

export function noticeStatusLabel(s: string): string {
  return s === 'sent' ? msg('Sent', { id: 'notices.tab.sent' }) : s === 'failed' ? msg('Failed', { id: 'notice.failed' }) : msg('Waiting', { id: 'notices.tab.pending' });
}

export function noticeFlagLabel(f: string): string {
  switch (f) {
    case 'failed':
      return msg('Failed', { id: 'notice.failed' });
    case 'overdue':
      return msg('Overdue', { id: 'notice.overdue' });
    case 'incomplete':
      return msg('Text missing', { id: 'notice.incomplete' });
    case 'late':
      return msg('Sent late', { id: 'notices.tab.late' });
    default:
      return f;
  }
}

export function lineCategoryLabel(c: string): string {
  switch (c) {
    case 'examination':
      return msg('Examination', { id: 'line.examination' });
    case 'diagnostics':
      return msg('Diagnostics', { id: 'line.diagnostics' });
    case 'medication':
      return msg('Medication', { id: 'line.medication' });
    case 'surgery':
      return msg('Surgery', { id: 'line.surgery' });
    case 'anaesthesia':
      return msg('Anaesthesia', { id: 'line.anaesthesia' });
    case 'hospitalisation':
      return msg('Hospitalisation', { id: 'line.hospitalisation' });
    case 'food':
      return msg('Food', { id: 'line.food' });
    default:
      return c;
  }
}

export function paymentIntervalLabel(i: string): string {
  switch (i) {
    case 'year':
      return msg('Yearly', { id: 'interval.year' });
    case 'half-year':
      return msg('Every six months', { id: 'interval.half-year' });
    case 'quarter':
      return msg('Quarterly', { id: 'interval.quarter' });
    case 'month':
      return msg('Monthly', { id: 'interval.month' });
    default:
      return i;
  }
}

export function jobLabel(name: string): string {
  switch (name) {
    case 'policies.application-expiry':
      return msg('Expiry of applications', { id: 'job.application-expiry' });
    case 'policies.proposal-expiry':
      return msg('Expiry of transfers', { id: 'job.proposal-expiry' });
    case 'policies.offer-expiry':
      return msg('Expiry of offers', { id: 'job.offer-expiry' });
    case 'policies.renewal':
      return msg('Renewal', { id: 'job.renewal' });
    case 'parties.retention':
      return msg('Retention', { id: 'job.retention' });
    case 'claims.information-requests':
      return msg('Reminders and expiry of requests for information', { id: 'job.information-requests' });
    case 'billing.invoicing':
      return msg('Invoicing', { id: 'job.invoicing' });
    default:
      return name;
  }
}

export function runStatusLabel(s: string): string {
  switch (s) {
    case 'running':
      return msg('Running', { id: 'run.running' });
    case 'succeeded':
      return msg('Done', { id: 'run.succeeded' });
    case 'failed':
      return msg('Failed', { id: 'run.failed' });
    case 'skipped':
      return msg('Skipped', { id: 'run.skipped' });
    default:
      return s;
  }
}

/** succeeded is done; failed stands out with a strong border; running waits; skipped is grey. */
export function runStatusVariant(s: string): 'success' | 'danger' | 'warning' | 'neutral' {
  return s === 'succeeded' ? 'success' : s === 'failed' ? 'danger' : s === 'running' ? 'warning' : 'neutral';
}

export function runTriggerLabel(t: string): string {
  switch (t) {
    case 'schedule':
      return msg('Schedule', { id: 'run.schedule' });
    case 'manual':
      return msg('Run now', { id: 'run.manual' });
    case 'api':
      return msg('API call', { id: 'run.api' });
    default:
      return t;
  }
}

export function scheduleLabel(s: { kind: string; at?: string; seconds?: number }): string {
  return s.kind === 'daily' ? `${msg('Daily at', { id: 'job.dailyAt' })} ${s.at}` : `${msg('Every', { id: 'job.every' })} ${s.seconds} s`;
}

export function identifierLabel(t: string): string {
  switch (t) {
    case 'microchip':
      return msg('Microchip', { id: 'animal.microchip' });
    case 'registration':
      return msg('Registration number', { id: 'animal.registration' });
    case 'passport':
      return msg('Passport', { id: 'animal.passport' });
    default:
      return t;
  }
}

/** How the customer accepted: the channel's name. */
export function channelLabelFor(c: string): string {
  switch (c) {
    case 'phone':
      return msg('Phone', { id: 'party.phone' });
    case 'paper':
      return msg('Paper', { id: 'policy.channelPaper' });
    case 'web':
      return msg('Web', { id: 'policy.channelWeb' });
    case 'app':
      return msg('App', { id: 'policy.channelApp' });
    default:
      return c;
  }
}

export function documentLabel(t: string): string {
  switch (t) {
    case 'terms':
      return msg('Terms', { id: 'policy.docTerms' });
    case 'pre-contract':
      return msg('Pre-contract information', { id: 'policy.docPreContract' });
    case 'ipid':
      return msg('Product fact sheet', { id: 'policy.docIpid' });
    default:
      return t;
  }
}

export function cancellationLabel(r: string): string {
  switch (r) {
    case 'customer-term-end':
      return msg('The customer, at the end of the term', { id: 'cancel.customer-term-end' });
    case 'customer-immediate':
      return msg('The customer, at once', { id: 'cancel.customer-immediate' });
    case 'withdrawal':
      return msg('Withdrawal within the cooling-off period', { id: 'cancel.withdrawal' });
    case 'need-ceased':
      return msg('The need ceased, e.g. the animal died', { id: 'cancel.need-ceased' });
    case 'insurer-term-end':
      return msg('The insurer, at the end of the term', { id: 'cancel.insurer-term-end' });
    case 'insurer-breach':
      return msg('The insurer, for a breach', { id: 'cancel.insurer-breach' });
    case 'unpaid-premium':
      return msg('Unpaid premium', { id: 'cancel.unpaid-premium' });
    default:
      return r;
  }
}

export function underwritingLabel(o: string): string {
  switch (o) {
    case 'accept':
      return msg('Accepted', { id: 'uw.accept' });
    case 'accept-with-riders':
      return msg('Accepted with riders', { id: 'uw.accept-with-riders' });
    case 'refer':
      return msg('Referred to an underwriter', { id: 'uw.refer' });
    case 'decline':
      return msg('Declined', { id: 'uw.decline' });
    default:
      return o;
  }
}

export function groupKindLabel(k: string): string {
  return k === 'litter' ? msg('Litter group', { id: 'group.litter' }) : k === 'household' ? msg('Household', { id: 'group.household' }) : k;
}

export function erasureBasisLabel(b: string): string {
  return b === 'subject-request' ? msg('The person asked', { id: 'erasure.subject' }) : b === 'retention-expired' ? msg('Retention ended', { id: 'erasure.retention' }) : b;
}

export function erasureOutcomeLabel(o: string): string {
  return o === 'approved' ? msg('Anonymized', { id: 'party.anonymized' }) : o === 'rejected' ? msg('Rejected', { id: 'jobs.rejectedBadge' }) : o;
}

export function payoutStatusLabel(s: string): string {
  switch (s) {
    case 'awaiting-details':
      return msg('Awaiting details', { id: 'payout.awaitingDetails' });
    case 'held':
      return msg('Held', { id: 'payout.held' });
    case 'pending':
      return msg('Sent', { id: 'payout.pending' });
    case 'paid':
      return msg('Paid', { id: 'invoice.paid' });
    case 'failed':
      return msg('Failed', { id: 'notice.failed' });
    default:
      return s;
  }
}

export function offerStatusLabel(s: string): string {
  switch (s) {
    case 'open':
      return msg('Open', { id: 'offer.status.open' });
    case 'accepted':
      return msg('Accepted', { id: 'offer.status.accepted' });
    case 'expired':
      return msg('Expired', { id: 'offer.status.expired' });
    case 'withdrawn':
      return msg('Withdrawn', { id: 'offer.status.withdrawn' });
    default:
      return s;
  }
}

export function offerErasureBasisLabel(b: string): string {
  switch (b) {
    case 'retention':
      return msg('Retention ended', { id: 'erasure.retention' });
    case 'erasure-request':
      return msg('The person asked', { id: 'erasure.subject' });
    case 'party-anonymized':
      return msg('The customer was anonymized', { id: 'offer.erasure.party' });
    default:
      return b;
  }
}

export function requestedViaLabel(v: string): string {
  switch (v) {
    case 'phone':
      return msg('Phone', { id: 'offer.via.phone' });
    case 'email':
      return msg('Email', { id: 'offer.via.email' });
    case 'web':
      return msg('Web', { id: 'offer.via.web' });
    case 'other':
      return msg('Other', { id: 'offer.via.other' });
    default:
      return v;
  }
}

/** Why an offer's price does not hold (ADR 0047). */
export function offerDifferenceLabel(d: string): string {
  switch (d) {
    case 'product-version':
      return msg('another product version', { id: 'offer.diff.product' });
    case 'choices':
      return msg('other choices', { id: 'offer.diff.choices' });
    case 'animal':
      return msg('another animal', { id: 'offer.diff.animal' });
    case 'zone':
      return msg('another zone', { id: 'offer.diff.zone' });
    case 'group':
      return msg('a group', { id: 'offer.diff.group' });
    case 'facts':
      return msg('other facts the price read', { id: 'offer.diff.facts' });
    default:
      return d;
  }
}

/** A part of an import (ADR 0049). */
export function importPartLabel(p: string): string {
  switch (p) {
    case 'parties':
      return msg('Parties', { id: 'import.part.parties' });
    case 'animals':
      return msg('Animals', { id: 'import.part.animals' });
    case 'policies':
      return msg('Policies', { id: 'import.part.policies' });
    case 'payers':
      return msg('Payers', { id: 'import.part.payers' });
    case 'claim-history':
      return msg('Claims history', { id: 'import.part.history' });
    case 'limits':
      return msg('Consumed limits', { id: 'import.part.limits' });
    case 'deductible-periods':
      return msg('Deductible periods', { id: 'import.part.periods' });
    case 'claims':
      return msg('Open claims', { id: 'import.part.claims' });
    default:
      return p;
  }
}

/** A measure of an import's control totals. */
export function importMeasureLabel(m: string): string {
  switch (m) {
    case 'premium':
      return msg('Premium', { id: 'import.measure.premium' });
    case 'openInvoices':
      return msg('Open invoices', { id: 'import.measure.openInvoices' });
    case 'paid':
      return msg('Paid', { id: 'import.measure.paid' });
    case 'consumed':
      return msg('Consumed of the limit', { id: 'import.measure.consumed' });
    case 'reserve':
      return msg('Reserve', { id: 'import.measure.reserve' });
    default:
      return m;
  }
}

export function importStatusLabel(s: string): string {
  switch (s) {
    case 'invalid':
      return msg('Has problems', { id: 'import.status.invalid' });
    case 'validated':
      return msg('Ready to load', { id: 'import.status.validated' });
    case 'loaded':
      return msg('Loaded', { id: 'import.status.loaded' });
    case 'failed':
      return msg('Stopped', { id: 'import.status.failed' });
    default:
      return s;
  }
}

/** Loaded is done: a solid line. Waiting to be loaded: dashed. The others plain. Never colour (the design system). */
export const importStatusBadge = (s: string): string => (s === 'loaded' ? 'pv-badge pv-badge--solid' : s === 'validated' ? 'pv-badge pv-badge--pending' : 'pv-badge');
