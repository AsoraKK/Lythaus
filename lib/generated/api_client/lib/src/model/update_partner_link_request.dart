//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:lythaus_api_client/src/model/update_partner_link_request_one_of.dart';
import 'package:lythaus_api_client/src/model/update_partner_link_request_one_of1.dart';
import 'package:built_collection/built_collection.dart';
import 'package:lythaus_api_client/src/model/update_partner_link_request_one_of2.dart';
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';
import 'package:one_of/one_of.dart';

part 'update_partner_link_request.g.dart';

/// UpdatePartnerLinkRequest
///
/// Properties:
/// * [action]
/// * [consentId]
/// * [variantId]
/// * [termsVersion]
/// * [expectedRevision]
/// * [invitationToken]
/// * [agree]
@BuiltValue()
abstract class UpdatePartnerLinkRequest implements Built<UpdatePartnerLinkRequest, UpdatePartnerLinkRequestBuilder> {
  /// One Of [UpdatePartnerLinkRequestOneOf], [UpdatePartnerLinkRequestOneOf1], [UpdatePartnerLinkRequestOneOf2]
  OneOf get oneOf;

  UpdatePartnerLinkRequest._();

  factory UpdatePartnerLinkRequest([void updates(UpdatePartnerLinkRequestBuilder b)]) = _$UpdatePartnerLinkRequest;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(UpdatePartnerLinkRequestBuilder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<UpdatePartnerLinkRequest> get serializer => _$UpdatePartnerLinkRequestSerializer();
}

class _$UpdatePartnerLinkRequestSerializer implements PrimitiveSerializer<UpdatePartnerLinkRequest> {
  @override
  final Iterable<Type> types = const [UpdatePartnerLinkRequest, _$UpdatePartnerLinkRequest];

  @override
  final String wireName = r'UpdatePartnerLinkRequest';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    UpdatePartnerLinkRequest object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
  }

  @override
  Object serialize(
    Serializers serializers,
    UpdatePartnerLinkRequest object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final oneOf = object.oneOf;
    return serializers.serialize(oneOf.value, specifiedType: FullType(oneOf.valueType))!;
  }

  @override
  UpdatePartnerLinkRequest deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = UpdatePartnerLinkRequestBuilder();
    Object? oneOfDataSrc;
    final targetType = const FullType(OneOf, [FullType(UpdatePartnerLinkRequestOneOf), FullType(UpdatePartnerLinkRequestOneOf1), FullType(UpdatePartnerLinkRequestOneOf2), ]);
    oneOfDataSrc = serialized;
    result.oneOf = serializers.deserialize(oneOfDataSrc, specifiedType: targetType) as OneOf;
    return result.build();
  }
}

class UpdatePartnerLinkRequestActionEnum extends EnumClass {

  @BuiltValueEnumConst(wireName: r'link')
  static const UpdatePartnerLinkRequestActionEnum link = _$updatePartnerLinkRequestActionEnum_link;

  static Serializer<UpdatePartnerLinkRequestActionEnum> get serializer => _$updatePartnerLinkRequestActionEnumSerializer;

  const UpdatePartnerLinkRequestActionEnum._(String name): super(name);

  static BuiltSet<UpdatePartnerLinkRequestActionEnum> get values => _$updatePartnerLinkRequestActionEnumValues;
  static UpdatePartnerLinkRequestActionEnum valueOf(String name) => _$updatePartnerLinkRequestActionEnumValueOf(name);
}
