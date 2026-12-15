/**
 * Postmark Webhook Payload Schemas
 *
 * Zod schemas for validating Postmark webhook payloads.
 * - Base schema validates required fields (RecordType, MessageID)
 * - Unknown RecordTypes are accepted (logged + 200 in handler)
 * - Known RecordTypes have typed schemas for safe field access
 *
 * Reference: https://postmarkapp.com/developer/webhooks/webhooks-overview
 */

import { z } from 'zod';

/**
 * Known RecordTypes that we handle
 */
export const KNOWN_RECORD_TYPES = [
  'Delivery',
  'Open',
  'Click',
  'Bounce',
  'SpamComplaint',
  'SubscriptionChange',
] as const;

export type KnownRecordType = typeof KNOWN_RECORD_TYPES[number];

/**
 * Base schema for initial validation.
 * Accepts ANY RecordType string - unknown types are logged but not rejected.
 * This prevents breaking when Postmark adds new event types.
 */
export const PostmarkBasePayloadSchema = z.object({
  RecordType: z.string().min(1),
  MessageID: z.string().min(1),
  Recipient: z.string().email().optional(),
  Subject: z.string().optional(),
  Tag: z.string().optional(),
  ReceivedAt: z.string().optional(),
  Metadata: z.record(z.string()).optional(),
}).passthrough(); // Allow additional fields

export type PostmarkBasePayload = z.infer<typeof PostmarkBasePayloadSchema>;

/**
 * Check if a RecordType is one we know how to handle
 */
export function isKnownRecordType(recordType: string): recordType is KnownRecordType {
  return KNOWN_RECORD_TYPES.includes(recordType as KnownRecordType);
}

/**
 * Base fields present in all Postmark webhook payloads (typed version)
 */
const PostmarkTypedBaseSchema = z.object({
  RecordType: z.enum(KNOWN_RECORD_TYPES),
  MessageID: z.string().min(1),
  Recipient: z.string().email().optional(),
  Subject: z.string().optional(),
  Tag: z.string().optional(),
  ReceivedAt: z.string().optional(),
  Metadata: z.record(z.string()).optional(),
});

/**
 * Delivery event - email was successfully delivered
 */
export const PostmarkDeliverySchema = PostmarkTypedBaseSchema.extend({
  RecordType: z.literal('Delivery'),
  DeliveredAt: z.string().optional(),
  ServerID: z.number().optional(),
});

/**
 * Open event - email was opened
 */
export const PostmarkOpenSchema = PostmarkTypedBaseSchema.extend({
  RecordType: z.literal('Open'),
  FirstOpen: z.boolean().optional(),
  Client: z.object({
    Name: z.string().optional(),
    Company: z.string().optional(),
    Family: z.string().optional(),
  }).optional(),
  OS: z.object({
    Name: z.string().optional(),
    Company: z.string().optional(),
    Family: z.string().optional(),
  }).optional(),
  Platform: z.string().optional(),
  UserAgent: z.string().optional(),
  ReadSeconds: z.number().optional(),
  Geo: z.object({
    CountryISOCode: z.string().optional(),
    Country: z.string().optional(),
    RegionISOCode: z.string().optional(),
    Region: z.string().optional(),
    City: z.string().optional(),
    Zip: z.string().optional(),
    Coords: z.string().optional(),
    IP: z.string().optional(),
  }).optional(),
});

/**
 * Click event - link in email was clicked
 */
export const PostmarkClickSchema = PostmarkTypedBaseSchema.extend({
  RecordType: z.literal('Click'),
  OriginalLink: z.string().url().optional(),
  ClickLocation: z.string().optional(),
  Client: z.object({
    Name: z.string().optional(),
    Company: z.string().optional(),
    Family: z.string().optional(),
  }).optional(),
  OS: z.object({
    Name: z.string().optional(),
    Company: z.string().optional(),
    Family: z.string().optional(),
  }).optional(),
  Platform: z.string().optional(),
  UserAgent: z.string().optional(),
  Geo: z.object({
    CountryISOCode: z.string().optional(),
    Country: z.string().optional(),
    RegionISOCode: z.string().optional(),
    Region: z.string().optional(),
    City: z.string().optional(),
    Zip: z.string().optional(),
    Coords: z.string().optional(),
    IP: z.string().optional(),
  }).optional(),
});

/**
 * Bounce event - email bounced
 */
export const PostmarkBounceSchema = PostmarkTypedBaseSchema.extend({
  RecordType: z.literal('Bounce'),
  ID: z.number().optional(),
  BounceID: z.number().optional(),
  Type: z.enum([
    'HardBounce',
    'SoftBounce',
    'Transient',
    'Blocked',
    'Unknown',
    'Subscribe',
    'Unsubscribe',
    'AutoResponder',
    'AddressChange',
    'DnsError',
    'SpamNotification',
    'OpenRelayTest',
    'ChallengeVerification',
    'BadEmailAddress',
    'SpamComplaint',
    'ManuallyDeactivated',
    'Unconfirmed',
    'SMTPApiError',
    'InboundError',
    'DMARCPolicy',
    'TemplateRenderingFailed',
  ]).optional(),
  TypeCode: z.number().optional(),
  Name: z.string().optional(),
  Description: z.string().optional(),
  Details: z.string().optional(),
  Email: z.string().email().optional(),
  From: z.string().optional(),
  BouncedAt: z.string().optional(),
  DumpAvailable: z.boolean().optional(),
  Inactive: z.boolean().optional(),
  CanActivate: z.boolean().optional(),
  Content: z.string().optional(),
});

/**
 * SpamComplaint event - recipient marked email as spam
 */
export const PostmarkSpamComplaintSchema = PostmarkTypedBaseSchema.extend({
  RecordType: z.literal('SpamComplaint'),
  ID: z.number().optional(),
  Type: z.string().optional(),
  TypeCode: z.number().optional(),
  Name: z.string().optional(),
  Description: z.string().optional(),
  Details: z.string().optional(),
  Email: z.string().email().optional(),
  From: z.string().optional(),
  BouncedAt: z.string().optional(),
});

/**
 * SubscriptionChange event - recipient changed subscription preferences
 */
export const PostmarkSubscriptionChangeSchema = PostmarkTypedBaseSchema.extend({
  RecordType: z.literal('SubscriptionChange'),
  ChangedAt: z.string().optional(),
  SuppressionReason: z.string().optional(),
  SuppressSending: z.boolean().optional(),
  Origin: z.string().optional(),
});

/**
 * Union of all KNOWN Postmark webhook payloads.
 * Use PostmarkBasePayloadSchema for initial validation to accept unknown types.
 */
export const PostmarkWebhookPayloadSchema = z.discriminatedUnion('RecordType', [
  PostmarkDeliverySchema,
  PostmarkOpenSchema,
  PostmarkClickSchema,
  PostmarkBounceSchema,
  PostmarkSpamComplaintSchema,
  PostmarkSubscriptionChangeSchema,
]);

export type PostmarkWebhookPayload = z.infer<typeof PostmarkWebhookPayloadSchema>;
export type PostmarkBounce = z.infer<typeof PostmarkBounceSchema>;
export type PostmarkSpamComplaint = z.infer<typeof PostmarkSpamComplaintSchema>;
