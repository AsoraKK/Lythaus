//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:built_collection/built_collection.dart';
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';

part 'admin_report_context200_response.g.dart';

/// AdminReportContext200Response
///
/// Properties:
/// * [purpose]
/// * [limitedSample]
/// * [checks]
@BuiltValue()
abstract class AdminReportContext200Response implements Built<AdminReportContext200Response, AdminReportContext200ResponseBuilder> {
  @BuiltValueField(wireName: r'purpose')
  AdminReportContext200ResponsePurposeEnum get purpose;
  // enum purposeEnum {  review_only,  };

  @BuiltValueField(wireName: r'limitedSample')
  bool get limitedSample;

  @BuiltValueField(wireName: r'checks')
  BuiltSet<AdminReportContext200ResponseChecksEnum> get checks;
  // enum checksEnum {  compare_claim_with_evidence,  compare_repeated_opening,  check_reporting_overlap,  seek_confidential_provenance,  };

  AdminReportContext200Response._();

  factory AdminReportContext200Response([void updates(AdminReportContext200ResponseBuilder b)]) = _$AdminReportContext200Response;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(AdminReportContext200ResponseBuilder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<AdminReportContext200Response> get serializer => _$AdminReportContext200ResponseSerializer();
}

class _$AdminReportContext200ResponseSerializer implements PrimitiveSerializer<AdminReportContext200Response> {
  @override
  final Iterable<Type> types = const [AdminReportContext200Response, _$AdminReportContext200Response];

  @override
  final String wireName = r'AdminReportContext200Response';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    AdminReportContext200Response object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
    yield r'purpose';
    yield serializers.serialize(
      object.purpose,
      specifiedType: const FullType(AdminReportContext200ResponsePurposeEnum),
    );
    yield r'limitedSample';
    yield serializers.serialize(
      object.limitedSample,
      specifiedType: const FullType(bool),
    );
    yield r'checks';
    yield serializers.serialize(
      object.checks,
      specifiedType: const FullType(BuiltSet, [FullType(AdminReportContext200ResponseChecksEnum)]),
    );
  }

  @override
  Object serialize(
    Serializers serializers,
    AdminReportContext200Response object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return _serializeProperties(serializers, object, specifiedType: specifiedType).toList();
  }

  void _deserializeProperties(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
    required List<Object?> serializedList,
    required AdminReportContext200ResponseBuilder result,
    required List<Object?> unhandled,
  }) {
    for (var i = 0; i < serializedList.length; i += 2) {
      final key = serializedList[i] as String;
      final value = serializedList[i + 1];
      switch (key) {
        case r'purpose':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(AdminReportContext200ResponsePurposeEnum),
          ) as AdminReportContext200ResponsePurposeEnum;
          result.purpose = valueDes;
          break;
        case r'limitedSample':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(bool),
          ) as bool;
          result.limitedSample = valueDes;
          break;
        case r'checks':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(BuiltSet, [FullType(AdminReportContext200ResponseChecksEnum)]),
          ) as BuiltSet<AdminReportContext200ResponseChecksEnum>;
          result.checks.replace(valueDes);
          break;
        default:
          unhandled.add(key);
          unhandled.add(value);
          break;
      }
    }
  }

  @override
  AdminReportContext200Response deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = AdminReportContext200ResponseBuilder();
    final serializedList = (serialized as Iterable<Object?>).toList();
    final unhandled = <Object?>[];
    _deserializeProperties(
      serializers,
      serialized,
      specifiedType: specifiedType,
      serializedList: serializedList,
      unhandled: unhandled,
      result: result,
    );
    return result.build();
  }
}

class AdminReportContext200ResponsePurposeEnum extends EnumClass {

  @BuiltValueEnumConst(wireName: r'review_only')
  static const AdminReportContext200ResponsePurposeEnum reviewOnly = _$adminReportContext200ResponsePurposeEnum_reviewOnly;

  static Serializer<AdminReportContext200ResponsePurposeEnum> get serializer => _$adminReportContext200ResponsePurposeEnumSerializer;

  const AdminReportContext200ResponsePurposeEnum._(String name): super(name);

  static BuiltSet<AdminReportContext200ResponsePurposeEnum> get values => _$adminReportContext200ResponsePurposeEnumValues;
  static AdminReportContext200ResponsePurposeEnum valueOf(String name) => _$adminReportContext200ResponsePurposeEnumValueOf(name);
}

class AdminReportContext200ResponseChecksEnum extends EnumClass {

  @BuiltValueEnumConst(wireName: r'compare_claim_with_evidence')
  static const AdminReportContext200ResponseChecksEnum compareClaimWithEvidence = _$adminReportContext200ResponseChecksEnum_compareClaimWithEvidence;
  @BuiltValueEnumConst(wireName: r'compare_repeated_opening')
  static const AdminReportContext200ResponseChecksEnum compareRepeatedOpening = _$adminReportContext200ResponseChecksEnum_compareRepeatedOpening;
  @BuiltValueEnumConst(wireName: r'check_reporting_overlap')
  static const AdminReportContext200ResponseChecksEnum checkReportingOverlap = _$adminReportContext200ResponseChecksEnum_checkReportingOverlap;
  @BuiltValueEnumConst(wireName: r'seek_confidential_provenance')
  static const AdminReportContext200ResponseChecksEnum seekConfidentialProvenance = _$adminReportContext200ResponseChecksEnum_seekConfidentialProvenance;

  static Serializer<AdminReportContext200ResponseChecksEnum> get serializer => _$adminReportContext200ResponseChecksEnumSerializer;

  const AdminReportContext200ResponseChecksEnum._(String name): super(name);

  static BuiltSet<AdminReportContext200ResponseChecksEnum> get values => _$adminReportContext200ResponseChecksEnumValues;
  static AdminReportContext200ResponseChecksEnum valueOf(String name) => _$adminReportContext200ResponseChecksEnumValueOf(name);
}
