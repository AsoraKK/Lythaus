//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:built_collection/built_collection.dart';
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';

part 'fellowship_report_receipt.g.dart';

/// FellowshipReportReceipt
///
/// Properties:
/// * [id]
/// * [version]
/// * [state]
@BuiltValue()
abstract class FellowshipReportReceipt implements Built<FellowshipReportReceipt, FellowshipReportReceiptBuilder> {
  @BuiltValueField(wireName: r'id')
  String get id;

  @BuiltValueField(wireName: r'version')
  int get version;

  @BuiltValueField(wireName: r'state')
  FellowshipReportReceiptStateEnum get state;
  // enum stateEnum {  held,  };

  FellowshipReportReceipt._();

  factory FellowshipReportReceipt([void updates(FellowshipReportReceiptBuilder b)]) = _$FellowshipReportReceipt;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(FellowshipReportReceiptBuilder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<FellowshipReportReceipt> get serializer => _$FellowshipReportReceiptSerializer();
}

class _$FellowshipReportReceiptSerializer implements PrimitiveSerializer<FellowshipReportReceipt> {
  @override
  final Iterable<Type> types = const [FellowshipReportReceipt, _$FellowshipReportReceipt];

  @override
  final String wireName = r'FellowshipReportReceipt';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    FellowshipReportReceipt object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
    yield r'id';
    yield serializers.serialize(
      object.id,
      specifiedType: const FullType(String),
    );
    yield r'version';
    yield serializers.serialize(
      object.version,
      specifiedType: const FullType(int),
    );
    yield r'state';
    yield serializers.serialize(
      object.state,
      specifiedType: const FullType(FellowshipReportReceiptStateEnum),
    );
  }

  @override
  Object serialize(
    Serializers serializers,
    FellowshipReportReceipt object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return _serializeProperties(serializers, object, specifiedType: specifiedType).toList();
  }

  void _deserializeProperties(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
    required List<Object?> serializedList,
    required FellowshipReportReceiptBuilder result,
    required List<Object?> unhandled,
  }) {
    for (var i = 0; i < serializedList.length; i += 2) {
      final key = serializedList[i] as String;
      final value = serializedList[i + 1];
      switch (key) {
        case r'id':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.id = valueDes;
          break;
        case r'version':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(int),
          ) as int;
          result.version = valueDes;
          break;
        case r'state':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(FellowshipReportReceiptStateEnum),
          ) as FellowshipReportReceiptStateEnum;
          result.state = valueDes;
          break;
        default:
          unhandled.add(key);
          unhandled.add(value);
          break;
      }
    }
  }

  @override
  FellowshipReportReceipt deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = FellowshipReportReceiptBuilder();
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

class FellowshipReportReceiptStateEnum extends EnumClass {

  @BuiltValueEnumConst(wireName: r'held')
  static const FellowshipReportReceiptStateEnum held = _$fellowshipReportReceiptStateEnum_held;

  static Serializer<FellowshipReportReceiptStateEnum> get serializer => _$fellowshipReportReceiptStateEnumSerializer;

  const FellowshipReportReceiptStateEnum._(String name): super(name);

  static BuiltSet<FellowshipReportReceiptStateEnum> get values => _$fellowshipReportReceiptStateEnumValues;
  static FellowshipReportReceiptStateEnum valueOf(String name) => _$fellowshipReportReceiptStateEnumValueOf(name);
}
